/**
 * Save Audit Results to Supabase
 * 
 * Stores schema audit results and pillar scores for historical tracking.
 * This enables Content/Schema pillar to show real trends over time.
 */

import { enqueuePending, normalizeDomain } from '../../lib/domainStrength/domains.js';
import {
  normalizeAuthorityForAuditRecord,
  recomputeAuthorityTotal,
} from '../../lib/audit/authorityScore.js';
import {
  calculateSnippetReadiness,
  computeAiSummaryLikelihood,
} from '../../lib/audit/pillarScores.js';
import { createClient } from '@supabase/supabase-js';
import { computeSurfaceOutcomesRollup } from '../../lib/audit/surfaceOutcomes.js';
import { computeSurfaceVisibilityRollup } from '../../lib/audit/surfaceScores.js';
import { computeTopOfPageRollup } from '../../lib/audit/topOfPage.js';
import { attachUrlList } from '../../lib/audit/crawl-url-choice.mjs';
import {
  readDfsBacklinkScalars,
  appendDomainRankHistoryFromCache,
  normalizeDomainHost
} from '../../lib/audit/persistDfsBacklinkScalars.js';
import { resolveTrackingLocation } from '../../lib/keyword-ranking/tracking-location.js';
import { resolveKeywordClass } from '../../lib/keyword-ranking/tracking-class.js';

export const config = { maxDuration: 60 };

/** Release 2: prefer SERP brand kp_ours over GBP heuristic for audit_results KP flag. */
function resolveKnowledgePanelFields(localSignals, rankingAiData) {
  const raw = localSignals?.data?.knowledgePanelDetected;
  const gbpFlag = raw === true ? true : (raw === false ? false : null);
  const rows = rankingAiData?.combinedRows;
  if (!Array.isArray(rows) || rows.length === 0) {
    return { knowledge_panel_detected: gbpFlag, knowledge_panel_source: gbpFlag == null ? null : 'gbp' };
  }
  const brandRows = rows.filter((row) => {
    const kw = String(row.keyword || '').trim();
    const cls = row.keyword_class
      ? String(row.keyword_class).trim()
      : resolveKeywordClass(kw).keyword_class;
    return cls === 'brand';
  });
  if (brandRows.length === 0) {
    return { knowledge_panel_detected: gbpFlag, knowledge_panel_source: gbpFlag == null ? null : 'gbp' };
  }
  return {
    knowledge_panel_detected: brandRows.some((r) => r.kp_ours === true),
    knowledge_panel_source: 'serp',
  };
}

// ---- Schema_pages_detail merge helpers -----------------------------------
// Added 2026-04-17: When a schema audit run transiently drops a URL (e.g. a
// fetch timeout or an upstream cache serving a shorter URL list), the saved
// schema_pages_detail used to lose that URL wholesale and downstream rules
// (schema_present_core, schema_qa_gate_page) would report "missing from
// audit" for a page that demonstrably has schema on the live site. We now
// merge the new payload with the last saved payload: successful entries
// present in the previous run but absent from the new run get carried over
// and tagged `stale: true` so consumers can surface the reason. A 14-day
// freshness cap prevents truly deleted URLs from lingering forever.
const SCHEMA_PAGES_DETAIL_STALE_TTL_MS = 14 * 24 * 60 * 60 * 1000;

async function fetchPreviousSchemaPagesDetail(supabaseUrl, supabaseKey, propertyUrl) {
  if (!supabaseUrl || !supabaseKey || !propertyUrl) return { pages: [], auditDate: null };
  try {
    const qs = `property_url=eq.${encodeURIComponent(propertyUrl)}` +
      `&schema_pages_detail=not.is.null` +
      `&order=audit_date.desc&limit=1&select=audit_date,schema_pages_detail`;
    const resp = await fetch(`${supabaseUrl}/rest/v1/audit_results?${qs}`, {
      headers: {
        'Content-Type': 'application/json',
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`
      }
    });
    if (!resp.ok) return { pages: [], auditDate: null };
    const data = await resp.json();
    if (!Array.isArray(data) || data.length === 0) return { pages: [], auditDate: null };
    const latest = data[0] || {};
    const raw = latest.schema_pages_detail;
    let parsed = raw;
    if (typeof raw === 'string') {
      try { parsed = JSON.parse(raw); } catch { parsed = null; }
    }
    if (!Array.isArray(parsed)) return { pages: [], auditDate: latest.audit_date || null };
    return { pages: parsed, auditDate: latest.audit_date || null };
  } catch (err) {
    console.warn('[Save Audit] Previous schema_pages_detail fetch failed:', err?.message || err);
    return { pages: [], auditDate: null };
  }
}

function previousEntryIsStillUseful(entry, staleSinceMs) {
  if (!entry || typeof entry !== 'object') return false;
  if (!entry.url) return false;
  const hasSchemaTrue = entry.hasSchema === true;
  const hasTypes = Array.isArray(entry.schemaTypes) && entry.schemaTypes.length > 0;
  if (!hasSchemaTrue && !hasTypes) return false;
  if (!Number.isFinite(staleSinceMs)) return true;
  return staleSinceMs >= Date.now() - SCHEMA_PAGES_DETAIL_STALE_TTL_MS;
}

/** True when ranking_ai_data has a non-empty combinedRows array. */
function hasRealRankingAiData(rankingAiData) {
  return rankingAiData !== null && rankingAiData !== undefined
    && typeof rankingAiData === 'object'
    && Array.isArray(rankingAiData.combinedRows)
    && rankingAiData.combinedRows.length > 0;
}

/**
 * Surface Visibility for AI Summary Likelihood (same input the AI Health UI uses).
 * Prefer scores.surfaceVisibility / surface rollup — never the GSC Visibility pillar.
 */
function resolveSurfaceVisibilityForAiSummary(scores, rankingAiData) {
  if (scores?.surfaceVisibility != null && Number.isFinite(Number(scores.surfaceVisibility))) {
    return Math.round(Number(scores.surfaceVisibility));
  }
  if (typeof scores?.visibility === 'object' && scores.visibility?.byClass) {
    const n = Number(scores.visibility.overall ?? scores.visibility.score);
    if (Number.isFinite(n)) return Math.round(n);
  }
  if (hasRealRankingAiData(rankingAiData)) {
    const roll = computeSurfaceVisibilityRollup(rankingAiData.combinedRows);
    const n = Number(roll?.overall);
    if (Number.isFinite(n)) return Math.round(n);
  }
  return null;
}

function resolveAiCitationRate(rankingAiData) {
  if (!hasRealRankingAiData(rankingAiData)) return 0;
  const outcomes = computeSurfaceOutcomesRollup(rankingAiData.combinedRows);
  const aiRow = outcomes?.rows?.find((r) => r.key === 'ai_answer');
  return aiRow?.overall?.pct != null ? Number(aiRow.overall.pct) : 0;
}

function buildAiSummaryPayload(scores, snippetReadiness, rankingAiData) {
  if (!scores) return { summary: null, score: null, components: null };
  // Mirror AI Health UI: overwrite visibility with Surface before snippet + composite.
  const surfaceVis = resolveSurfaceVisibilityForAiSummary(scores, rankingAiData);
  const scoresForAi = surfaceVis != null
    ? { ...scores, visibility: { score: surfaceVis, overall: surfaceVis, byClass: scores.visibility?.byClass } }
    : scores;
  const snippetReadinessScore = calculateSnippetReadiness(scoresForAi);
  const visibilityScore = surfaceVis != null
    ? surfaceVis
    : (typeof scores.visibility === 'object' && scores.visibility
      ? Number(scores.visibility.score ?? scores.visibility.overall) || 0
      : Number(scores.visibility) || 0);
  const brandScore = scores.brandOverlay?.score || 0;
  const aiCitationRate = resolveAiCitationRate(rankingAiData);
  if (snippetReadinessScore === 0 && brandScore === 0) {
    return { summary: null, score: null, components: null };
  }
  // Shared with UI: lib/audit/pillarScores.js → computeAiSummaryLikelihood (35/25/25/15)
  const summary = computeAiSummaryLikelihood(
    snippetReadinessScore,
    visibilityScore,
    brandScore,
    aiCitationRate
  );
  const reasons = [];
  if (snippetReadinessScore < 70) {
    reasons.push('Improve FAQ/HowTo/Article blocks and schema to raise snippet readiness.');
  }
  if (visibilityScore < 70) {
    reasons.push('Win more served answer surfaces on money keywords (surface visibility).');
  }
  if (brandScore < 70) {
    reasons.push('Strengthen branded search and entity signals.');
  }
  if (aiCitationRate < 70) {
    reasons.push('Earn citations in AI answer surfaces on money keywords.');
  }
  return {
    summary: { ...summary, reasons },
    score: summary.score,
    components: {
      snippetReadiness: Math.round(snippetReadinessScore),
      visibility: Math.round(visibilityScore),
      brand: Math.round(brandScore),
      aiCitationRate: Math.round(aiCitationRate),
    },
  };
}

/** Omit ranking columns from PATCH/POST when GSC-only save did not supply rows (prevents wiping JSONB). */
function stripNullRankingFields(record) {
  if (!record || typeof record !== 'object') return;
  if (!hasRealRankingAiData(record.ranking_ai_data)) {
    delete record.ranking_ai_data;
  }
  if (record.ranking_ai_pillar_scores === null || record.ranking_ai_pillar_scores === undefined) {
    delete record.ranking_ai_pillar_scores;
  }
  // Never wipe persisted Surface / Top with null on GSC-only / partial saves
  if (record.surface_visibility_score === null || record.surface_visibility_score === undefined) {
    delete record.surface_visibility_score;
  }
  if (record.top_of_page_score === null || record.top_of_page_score === undefined) {
    delete record.top_of_page_score;
  }
}

/** Compute Surface Visibility + Top of page from Ranking & AI rows (or explicit scores). */
function resolveSurfaceTopScores(scores, rankingAiData) {
  let surface = null;
  let top = null;
  if (scores?.surfaceVisibility != null && Number.isFinite(Number(scores.surfaceVisibility))) {
    surface = Math.round(Number(scores.surfaceVisibility));
  }
  if (scores?.topOfPage != null && Number.isFinite(Number(scores.topOfPage))) {
    top = Math.round(Number(scores.topOfPage));
  }
  if ((surface == null || top == null) && hasRealRankingAiData(rankingAiData)) {
    const rows = rankingAiData.combinedRows;
    const hasStack = rows.some((r) => Array.isArray(r.serp_surface_stack) && r.serp_surface_stack.length > 0);
    if (hasStack) {
      if (surface == null) {
        surface = Math.round(Number(computeSurfaceVisibilityRollup(rows).overall) || 0);
      }
      if (top == null) {
        top = Math.round(Number(computeTopOfPageRollup(rows).overall) || 0);
      }
    }
  }
  // Hero dial often stores surface under visibility when source === 'surface'
  if (surface == null && scores?.visibility && typeof scores.visibility === 'object'
      && scores.visibility.source === 'surface') {
    const v = Number(scores.visibility.score ?? scores.visibility.overall);
    if (Number.isFinite(v)) surface = Math.round(v);
  }
  return { surface, top };
}

function mergeSchemaPagesDetail(newPages, prevPages, prevAuditDate) {
  if (!Array.isArray(newPages) || newPages.length === 0) return newPages;
  if (!Array.isArray(prevPages) || prevPages.length === 0) return newPages;
  const byUrl = new Map();
  newPages.forEach((p) => { if (p && p.url) byUrl.set(p.url, p); });
  const staleSinceMs = prevAuditDate ? new Date(prevAuditDate).getTime() : null;
  let carried = 0;
  prevPages.forEach((prev) => {
    if (!prev || !prev.url || byUrl.has(prev.url)) return;
    if (!previousEntryIsStillUseful(prev, staleSinceMs)) return;
    byUrl.set(prev.url, { ...prev, stale: true, staleSince: prevAuditDate || null });
    carried += 1;
  });
  if (carried > 0) {
    console.log(`[Save Audit] Merged ${carried} previous schema_pages_detail entry(ies) carried over as stale (prev audit: ${prevAuditDate || 'unknown'}).`);
  }
  return Array.from(byUrl.values());
}

// ---- impl_audit_snapshots (snapshot_key='qa') sync -----------------------
// Added 2026-04-22 (follow-up to the 2026-04-17 resilience work). Previously
// a full schema audit wrote audit_results.schema_pages_detail but NOT
// impl_audit_snapshots (snapshot_key='qa'). The Traditional SEO page modal's
// fallback check requires BOTH signals (schemaPage + qaGate), so any URL that
// appeared in today's schema_pages_detail but was missing from the last qa
// snapshot would have its schema rules flipped to `pass*` forever — until the
// user manually re-ran the Implementation-tab Schema QA gate button. This
// helper mirrors today's schema audit payload into impl_audit_snapshots with
// snapshot_key='qa' so both tables stay in lockstep from a single full run.
// Mirrors the write shape of api/aigeo/impl-snapshots.js (POST handler) so
// the GET handler + hydrateImplementationCachesFromSupabase see it.
function deriveQaGeneratedAtIso(payload) {
  const candidates = [
    payload?.meta?.generatedAt,
    payload?.generatedAt,
    payload?.data?.generatedAt
  ];
  for (const candidate of candidates) {
    const ts = Date.parse(String(candidate || ''));
    if (Number.isFinite(ts) && ts > 0) return new Date(ts).toISOString();
  }
  return null;
}

function deriveQaMode(payload) {
  const raw = String(
    payload?.data?.mode
    || payload?.meta?.selection?.mode
    || ''
  ).toLowerCase();
  return raw === 'sample' ? 'sample' : 'full';
}

async function upsertImplAuditQaSnapshot(supabaseUrl, supabaseKey, propertyUrl, schemaAudit) {
  if (!supabaseUrl || !supabaseKey || !propertyUrl) return { saved: false, reason: 'missing_env' };
  const payload = schemaAudit && typeof schemaAudit === 'object' ? schemaAudit : null;
  const qaGate = payload?.data?.qaGate;
  if (!qaGate || typeof qaGate !== 'object') return { saved: false, reason: 'no_qagate' };

  const stamped = {
    ...payload,
    status: String(payload.status || '').toLowerCase() === 'error' ? payload.status : (payload.status || 'ok')
  };
  const row = {
    property_url: String(propertyUrl).trim(),
    snapshot_key: 'qa',
    mode: deriveQaMode(stamped),
    payload: stamped,
    generated_at: deriveQaGeneratedAtIso(payload),
    updated_at: new Date().toISOString()
  };

  try {
    const resp = await fetch(
      `${supabaseUrl}/rest/v1/impl_audit_snapshots?on_conflict=property_url,snapshot_key,mode`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: supabaseKey,
          Authorization: `Bearer ${supabaseKey}`,
          Prefer: 'resolution=merge-duplicates,return=minimal'
        },
        body: JSON.stringify(row)
      }
    );
    if (!resp.ok) {
      const detail = await resp.text().catch(() => '');
      console.warn(`[Save Audit] impl_audit_snapshots qa upsert failed (${resp.status}): ${detail.slice(0, 200)}`);
      return { saved: false, reason: `http_${resp.status}` };
    }
    return { saved: true };
  } catch (err) {
    console.warn('[Save Audit] impl_audit_snapshots qa upsert error:', err?.message || err);
    return { saved: false, reason: 'exception' };
  }
}

export default async function handler(req, res) {
  // Set CORS headers
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  
  // Handle preflight
  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }
  
  // Only allow POST requests
  if (req.method !== 'POST') {
    return res.status(405).json({
      status: 'error',
      message: 'Method not allowed. Use POST.',
      meta: { generatedAt: new Date().toISOString() }
    });
  }

  try {
    // Check request size before processing (Vercel limit is ~4.5MB)
    const contentLength = req.headers['content-length'];
    if (contentLength && parseInt(contentLength) > 4 * 1024 * 1024) {
      console.warn(`[Supabase Save] ⚠ Request too large: ${Math.round(parseInt(contentLength) / 1024)}KB (limit: 4MB)`);
      return res.status(413).json({
        status: 'error',
        message: 'Request payload too large',
        details: `Payload size: ${Math.round(parseInt(contentLength) / 1024)}KB, limit: 4MB. Consider reducing query_pages or other large data fields.`,
        meta: { generatedAt: new Date().toISOString() }
      });
    }
    
    // In Vercel serverless functions, req.body should be automatically parsed for JSON
    // Access it once and immediately extract all needed data to avoid "body already read" errors
    let bodyData;
    
    try {
      // Access req.body once - Vercel should have already parsed it if Content-Type is application/json
      bodyData = req.body;
      
      // If body is undefined or null, the request might not have a body
      if (bodyData === undefined || bodyData === null) {
        return res.status(400).json({
          status: 'error',
          message: 'Request body is missing',
          meta: { generatedAt: new Date().toISOString() }
        });
      }
      
      // If body is a string, try to parse it (shouldn't happen in Vercel, but safety check)
      if (typeof bodyData === 'string') {
        try {
          bodyData = JSON.parse(bodyData);
        } catch (parseError) {
          return res.status(400).json({
            status: 'error',
            message: 'Invalid JSON in request body',
            details: parseError.message,
            meta: { generatedAt: new Date().toISOString() }
          });
        }
      }
      
      // Validate body is an object (not array, not null)
      if (typeof bodyData !== 'object' || Array.isArray(bodyData) || bodyData === null) {
        return res.status(400).json({
          status: 'error',
          message: 'Request body must be a JSON object',
          meta: { generatedAt: new Date().toISOString() }
        });
      }
    } catch (bodyError) {
      // If we can't read the body, it might have already been consumed
      console.error('[Supabase Save] Error reading request body:', bodyError.message);
      return res.status(400).json({
        status: 'error',
        message: 'Could not read request body',
        details: bodyError.message,
        meta: { generatedAt: new Date().toISOString() }
      });
    }
    
    // Extract all needed data in one go - don't access bodyData again after this
    const {
      propertyUrl,
      auditDate,
      schemaAudit,
      scores,
      searchData,
      snippetReadiness,
      localSignals,
      backlinkMetrics, // Backlink metrics data for Authority score calculation
      moneyPagesSummary, // Phase 3: Money Pages summary for trend tracking
      moneySegmentMetrics, // Phase: Money Pages Priority Matrix - segment metrics for KPI tracker
      moneyPagePriorityData, // CRITICAL: Money Pages Priority Matrix data for Priority & Actions table
      rankingAiData, // Ranking & AI data (SERP rankings + AI Overview citations)
      rankingAiPillarScores, // Ranking & AI pillar percentages snapshot (computed client-side at save time)
      domainStrength // Domain strength snapshot for historical delta calculations
    } = bodyData;

    if (!propertyUrl || !auditDate) {
      return res.status(400).json({
        status: 'error',
        message: 'Missing required fields: propertyUrl, auditDate',
        meta: { generatedAt: new Date().toISOString() }
      });
    }

    // Get Supabase credentials from environment (needed for partial update merges)
    const supabaseUrl = process.env.SUPABASE_URL;
    const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!supabaseUrl || !supabaseKey) {
      return res.status(500).json({
        status: 'error',
        message: 'Supabase not configured. Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY environment variables.',
        meta: { generatedAt: new Date().toISOString() }
      });
    }

    // CRITICAL: Handle partial updates (e.g., only rankingAiData sent from Ranking & AI scan)
    // Fetch latest audit data to recompute computed fields with complete data
    let mergedScores = scores;
    let mergedSnippetReadiness = snippetReadiness;
    let mergedSchemaAudit = schemaAudit;
    let mergedLocalSignals = localSignals;
    let mergedDomainStrength = domainStrength;
    
    // If only rankingAiData is sent (partial update), fetch latest audit to get other fields
    const isRankingAiDataOnlyUpdate = rankingAiData && !scores && !schemaAudit && !searchData;
    if (isRankingAiDataOnlyUpdate) {
      console.log('[Save Audit] Partial update detected (only rankingAiData). Fetching latest audit to recompute computed fields...');
      try {
        // Fetch latest audit from Supabase
        const latestAuditUrl = `${supabaseUrl}/rest/v1/audit_results?property_url=eq.${encodeURIComponent(propertyUrl)}&order=audit_date.desc&limit=1`;
        const latestAuditResp = await fetch(latestAuditUrl, {
          headers: {
            'Content-Type': 'application/json',
            apikey: process.env.SUPABASE_SERVICE_ROLE_KEY,
            Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`
          }
        });
        
        if (latestAuditResp.ok) {
          const latestAuditData = await latestAuditResp.json();
          if (Array.isArray(latestAuditData) && latestAuditData.length > 0) {
            const latest = latestAuditData[0];
            console.log(`[Save Audit] ✓ Fetched latest audit (${latest.audit_date}) for partial update`);
            
            // Parse JSON fields
            const parseJsonField = (field) => {
              if (!field) return null;
              if (typeof field === 'object') return field;
              try {
                return JSON.parse(field);
              } catch {
                return null;
              }
            };
            
            // Merge with latest audit data
            mergedScores = {
              visibility: latest.visibility_score ?? null,
              authority: latest.authority_score ?? null,
              contentSchema: latest.content_schema_score ?? null,
              localEntity: latest.local_entity_score ?? null,
              serviceArea: latest.service_area_score ?? null,
              aiSummaryScore: latest.ai_summary_score ?? null,
              moneyPagesMetrics: parseJsonField(latest.money_pages_metrics),
              authorityComponents: parseJsonField(latest.authority_by_segment) ? {
                // Reconstruct from available data if needed
                behaviour: null,
                ranking: null,
                backlinks: latest.authority_backlink_score ?? null,
                reviews: latest.authority_review_score ?? null
              } : null
            };
            mergedSnippetReadiness = null; // Not stored in audit_results, will use default
            mergedSchemaAudit = parseJsonField(latest.schema_pages_detail) ? { data: parseJsonField(latest.schema_pages_detail) } : null;
            mergedLocalSignals = {
              data: {
                napConsistencyScore: latest.nap_consistency_score ?? null,
                knowledgePanelDetected: latest.knowledge_panel_detected ?? null,
                serviceAreas: parseJsonField(latest.service_areas),
                locations: parseJsonField(latest.locations)
              }
            };
            mergedDomainStrength = parseJsonField(latest.domain_strength);
            
            console.log('[Save Audit] ✓ Merged latest audit data for computed fields calculation');
          } else {
            console.warn('[Save Audit] ⚠ No latest audit found for partial update. Computed fields will use defaults.');
          }
        } else {
          console.warn(`[Save Audit] ⚠ Failed to fetch latest audit for partial update: ${latestAuditResp.status}`);
        }
      } catch (fetchErr) {
        console.warn(`[Save Audit] ⚠ Error fetching latest audit for partial update: ${fetchErr.message}`);
      }
    }
    
    // Use merged data for computed fields calculation
    const finalScores = mergedScores || scores;
    const finalSnippetReadiness = mergedSnippetReadiness || snippetReadiness;
    const finalSchemaAudit = mergedSchemaAudit || schemaAudit;
    const finalLocalSignals = mergedLocalSignals || localSignals;
    const finalDomainStrength = mergedDomainStrength || domainStrength;

    // Use merged data for all calculations
    const schemaAuditToUse = finalSchemaAudit;
    const scoresToUse = finalScores;
    const snippetReadinessToUse = finalSnippetReadiness;
    const localSignalsToUse = finalLocalSignals;
    const domainStrengthToUse = finalDomainStrength;

    // Extract schema audit data
    const schemaData = schemaAuditToUse?.data || {};
    const schemaTypes = schemaData.schemaTypes || [];
    const getSchemaCounts = () => {
      const pagesArray = Array.isArray(schemaData.pages) ? schemaData.pages : null;
      const pagesWithSchemaArray = Array.isArray(schemaData.pagesWithSchema) ? schemaData.pagesWithSchema : null;

      const pagesWithSchemaCount = (typeof schemaData.pagesWithSchema === 'number' && schemaData.pagesWithSchema > 0)
        ? schemaData.pagesWithSchema
        : (pagesWithSchemaArray ? pagesWithSchemaArray.length : (pagesArray ? pagesArray.filter(p => p && p.hasSchema === true).length : 0));

      const totalPagesCount = (typeof schemaData.totalPages === 'number' && schemaData.totalPages > 0)
        ? schemaData.totalPages
        : (pagesArray ? pagesArray.length : (pagesWithSchemaArray ? pagesWithSchemaArray.length : pagesWithSchemaCount));

      const coverage = (typeof schemaData.coverage === 'number' && !Number.isNaN(schemaData.coverage))
        ? schemaData.coverage
        : (totalPagesCount > 0 ? (pagesWithSchemaCount / totalPagesCount) * 100 : 0);

      return { totalPagesCount, pagesWithSchemaCount, coverage };
    };
    const { totalPagesCount, pagesWithSchemaCount, coverage } = getSchemaCounts();
    const hasSchemaTypes = Array.isArray(schemaTypes) && schemaTypes.length > 0;
    const hasRichEligible = schemaData.richEligible && typeof schemaData.richEligible === 'object' &&
      Object.values(schemaData.richEligible).some(value => value === true);
    const hasSchemaPages =
      (Array.isArray(schemaData.pages) && schemaData.pages.length > 0) ||
      (Array.isArray(schemaData.pagesWithSchema) && schemaData.pagesWithSchema.length > 0) ||
      (typeof schemaData.totalPages === 'number' && schemaData.totalPages > 0) ||
      (typeof schemaData.pagesWithSchema === 'number' && schemaData.pagesWithSchema > 0);
    const hasSchemaPayload = !!schemaAuditToUse && (hasSchemaPages || hasSchemaTypes || hasRichEligible);
    
    // Debug: Log schema data structure to understand what's available
    console.log('[Save Audit] Schema data keys:', Object.keys(schemaData));
    console.log('[Save Audit] schemaData.pages type:', Array.isArray(schemaData.pages) ? 'array' : typeof schemaData.pages);
    console.log('[Save Audit] schemaData.pagesWithSchema type:', Array.isArray(schemaData.pagesWithSchema) ? 'array' : typeof schemaData.pagesWithSchema);
    if (Array.isArray(schemaData.pages) && schemaData.pages.length > 0) {
      console.log('[Save Audit] schemaData.pages sample:', JSON.stringify(schemaData.pages[0]));
    }
    
    // Extract foundation schemas
    const foundationTypes = ['Organization', 'Person', 'WebSite', 'BreadcrumbList'];
    const foundationSchemas = {};
    foundationTypes.forEach(type => {
      foundationSchemas[type] = !schemaData.missingTypes?.includes(type);
    });
    attachUrlList(foundationSchemas, schemaData.urlList);

    // Validate and prepare data for Supabase
    // Ensure numeric fields are numbers, not strings
    const ensureNumber = (val) => {
      if (val === null || val === undefined) return null;
      const num = typeof val === 'number' ? val : parseFloat(val);
      return isNaN(num) ? null : num;
    };
    
    // Ensure JSON fields are objects or null (not undefined)
    const ensureJson = (val) => {
      if (val === null || val === undefined) return null;
      if (typeof val === 'object') return val;
      try {
        return typeof val === 'string' ? JSON.parse(val) : null;
      } catch {
        return null;
      }
    };

    const extractMissingColumn = (errorText) => {
      if (!errorText || typeof errorText !== 'string') return null;
      let match = errorText.match(/Could not find the '([^']+)' column/i);
      if (!match) match = errorText.match(/column \"([^\"]+)\" of relation/i);
      if (!match) match = errorText.match(/column \"([^\"]+)\" does not exist/i);
      return match ? match[1] : null;
    };

    const stripMissingColumn = (payload, errorText) => {
      const missingColumn = extractMissingColumn(errorText);
      if (!missingColumn || !(missingColumn in payload)) return null;
      const nextPayload = { ...payload };
      delete nextPayload[missingColumn];
      return { missingColumn, nextPayload };
    };
    
    // Prepare data for Supabase
    const auditRecord = {
      property_url: String(propertyUrl).trim(),
      audit_date: String(auditDate).trim(), // Format: YYYY-MM-DD
      
      // Schema Audit Data
      schema_total_pages: hasSchemaPayload ? (ensureNumber(totalPagesCount) ?? 0) : null,
      schema_pages_with_schema: hasSchemaPayload ? (ensureNumber(pagesWithSchemaCount) ?? 0) : null,
      schema_coverage: hasSchemaPayload ? (ensureNumber(coverage) ?? 0) : null,
      schema_types: Array.isArray(schemaTypes) 
        ? schemaTypes.map(st => typeof st === 'string' ? st : st.type).filter(Boolean)
        : (hasSchemaPayload ? [] : null),
      schema_foundation: hasSchemaPayload ? (ensureJson(foundationSchemas) ?? {}) : null,
      schema_rich_eligible: hasSchemaPayload ? (ensureJson(schemaData.richEligible) ?? {}) : null,
      schema_missing_pages: Array.isArray(schemaData.missingSchemaPages)
        ? schemaData.missingSchemaPages.map(p => (typeof p === 'string' ? p : p.url)).filter(Boolean)
        : (hasSchemaPayload ? [] : null),
      // Detailed schema pages data (for scorecard) - SAVE ALL FIELDS from schema audit
      // Try schemaData.pages first (detailed array), then pagesWithSchema if it's an array
      schema_pages_detail: (() => {
        // First try: schemaData.pages (detailed array from schema audit)
        if (Array.isArray(schemaData.pages) && schemaData.pages.length > 0) {
          console.log('[Save Audit] Using schemaData.pages array:', schemaData.pages.length, 'pages');
          return schemaData.pages.map(p => ({
            url: p.url || '',
            title: p.title || null,
            metaDescription: p.metaDescription || null,
            hasSchema: p.hasSchema === true,
            hasInheritedSchema: p.hasInheritedSchema === true,
            schemaTypes: Array.isArray(p.schemaTypes) ? p.schemaTypes : (p.schemaTypes ? [p.schemaTypes] : []),
            error: p.error || null,
            errorType: p.errorType || null
          })).filter(p => p.url);
        }
        // Second try: pagesWithSchema if it's an array
        if (Array.isArray(schemaData.pagesWithSchema) && schemaData.pagesWithSchema.length > 0) {
          console.log('[Save Audit] Using schemaData.pagesWithSchema array:', schemaData.pagesWithSchema.length, 'pages');
          return schemaData.pagesWithSchema.map(p => ({
            url: typeof p === 'string' ? p : (p.url || ''),
            title: (typeof p === 'object' && p !== null) ? (p.title || null) : null,
            metaDescription: (typeof p === 'object' && p !== null) ? (p.metaDescription || null) : null,
            hasSchema: (typeof p === 'object' && p !== null) ? (p.hasSchema === true) : false,
            hasInheritedSchema: (typeof p === 'object' && p !== null) ? (p.hasInheritedSchema === true) : false,
            schemaTypes: Array.isArray(p.schemaTypes) ? p.schemaTypes : ((typeof p === 'object' && p !== null && p.schemaTypes) ? [p.schemaTypes] : []),
            error: (typeof p === 'object' && p !== null) ? (p.error || null) : null,
            errorType: (typeof p === 'object' && p !== null) ? (p.errorType || null) : null
          })).filter(p => p.url);
        }
        console.warn('[Save Audit] schema_pages_detail is missing - schema coverage will not be available in scorecard');
        return null;
      })(),
      
      // GSC query+page level data (for CTR metrics in scorecard)
      // Limit to 5000 items to prevent payload size issues (Vercel limit is ~4.5MB)
      query_pages: (() => {
        const qp = searchData?.queryPages;
        console.log('[Save Audit] queryPages check:', {
          exists: !!qp,
          isArray: Array.isArray(qp),
          length: Array.isArray(qp) ? qp.length : 'N/A',
          type: typeof qp,
          sample: Array.isArray(qp) && qp.length > 0 ? qp[0] : null
        });
        if (Array.isArray(qp) && qp.length > 0) {
          const mapped = qp.map(qpItem => ({
            query: qpItem.query || '',
            page: qpItem.page || qpItem.url || '',
            clicks: qpItem.clicks || 0,
            impressions: qpItem.impressions || 0,
            ctr: qpItem.ctr || 0, // Store as percentage (0-100)
            position: qpItem.position || qpItem.avg_position || null
          })).filter(qpItem => qpItem.query || qpItem.page);
          
          // Limit to 2000 items to prevent payload size issues (Vercel limit is ~4.5MB)
          // Each item is ~65 bytes, so 2000 items = ~130KB, leaving room for other fields
          if (mapped.length > 2000) {
            console.warn(`[Save Audit] ⚠ query_pages has ${mapped.length} items, truncating to 2000 to prevent payload size issues`);
            return mapped.slice(0, 2000);
          }
          return mapped;
        }
        console.warn('[Save Audit] queryPages is missing or empty - CTR metrics will not be available in scorecard');
        return null;
      })(),
      
      // GSC top queries (for top queries display)
      top_queries: (() => {
        const tq = searchData?.topQueries;
        if (Array.isArray(tq) && tq.length > 0) {
          console.log('[Save Audit] Saving topQueries:', tq.length, 'queries');
          return tq;
        }
        return null;
      })(),
      
      // GSC timeseries data (for trend charts) - store in audit_results for quick access
      gsc_timeseries: (() => {
        const ts = searchData?.timeseries;
        if (Array.isArray(ts) && ts.length > 0) {
          console.log('[Save Audit] Saving timeseries:', ts.length, 'data points');
          return ts;
        }
        return null;
      })(),
      
      // Date range used for this audit
      date_range: ensureNumber(searchData?.dateRange) || null,
      
      // GSC query-only totals for tracked keywords (PATCH A2)
      query_totals: (() => {
        const qt = searchData?.queryTotals;
        if (Array.isArray(qt) && qt.length > 0) {
          console.log('[Save Audit] Saving queryTotals:', qt.length, 'keywords');
          return qt;
        }
        return null;
      })(),
      
      // Pillar Scores
      visibility_score: ensureNumber(scoresToUse?.visibility),
      // Authority score: extract numeric score from object structure if needed
      authority_score: ensureNumber(
        (typeof scoresToUse?.authority === 'object' && scoresToUse?.authority !== null) 
          ? scoresToUse.authority.score 
          : scoresToUse?.authority
      ),
      local_entity_score: ensureNumber(scoresToUse?.localEntity),
      service_area_score: ensureNumber(scoresToUse?.serviceArea),
      content_schema_score: ensureNumber(scoresToUse?.contentSchema),
      snippet_readiness: ensureNumber(
        typeof snippetReadinessToUse === 'number' 
          ? snippetReadinessToUse 
          : (snippetReadinessToUse?.overallScore || null)
      ),
      
      // Phase 1: Brand Overlay and AI Summary (stored as JSON)
      brand_overlay: ensureJson(scoresToUse?.brandOverlay), // JSON object with score, label, metrics, notes
      brand_score: ensureNumber(scoresToUse?.brandOverlay?.score), // For trend charting

      // Surface Visibility + Top of page (headline dials — persist for trend chart SoT)
      ...(() => {
        const st = resolveSurfaceTopScores(scoresToUse, rankingAiData);
        return {
          surface_visibility_score: st.surface != null ? ensureNumber(st.surface) : null,
          top_of_page_score: st.top != null ? ensureNumber(st.top) : null,
        };
      })(),
      
      // Money Pages Performance (Phase 1 - stored as JSON)
      money_pages_metrics: ensureJson(scoresToUse?.moneyPagesMetrics), // JSON object: {overview: {...}, rows: [...]}
      
      // Phase 3: Money Pages Summary (compact summary for trend tracking)
      money_pages_summary: ensureJson(moneyPagesSummary), // JSON object: {count, impressions, clicks, ctr, avgPosition, shareOfImpressions, shareOfClicks, behaviourScore}
      money_pages_behaviour_score: ensureNumber(
        moneyPagesSummary && typeof moneyPagesSummary.behaviourScore === 'number'
          ? moneyPagesSummary.behaviourScore
          : null
      ), // For trend charting
      
      // Phase: Money Pages Priority Matrix - segment metrics for 12-month KPI tracker
      money_segment_metrics: ensureJson(moneySegmentMetrics), // JSON object: {allMoney, landingPages, eventPages, productPages} each with {clicks, impressions, ctr, avgPosition, behaviourScore}
      
      // CRITICAL: Money Pages Priority Matrix data for Priority & Actions table
      money_page_priority_data: ensureJson(moneyPagePriorityData), // JSON array: [{url, title, segmentType, clicks, impressions, ctr, avgPosition, impactLevel, difficultyLevel, priorityLevel}, ...]
      
      // Ranking & AI data (SERP rankings + AI Overview citations)
      ranking_ai_data: ensureJson(rankingAiData), // JSON object: {combinedRows: [...], summary: {...}}

      // Ranking & AI pillar percentages snapshot (for cheap delta reads across audits).
      // Computed client-side at save time using the real classifier, so this column is the
      // authoritative source for the five pillar percentages shown in the Keyword Ranking & AI tab.
      ranking_ai_pillar_scores: ensureJson(rankingAiPillarScores),
      
      // AI Summary Likelihood — same computeAiSummaryLikelihood as AI Health UI (35/25/25/15)
      ai_summary: (() => {
        const built = buildAiSummaryPayload(scoresToUse, snippetReadinessToUse, rankingAiData);
        return built.summary;
      })(),
      ai_summary_score: (() => {
        const built = buildAiSummaryPayload(scoresToUse, snippetReadinessToUse, rankingAiData);
        return built.score;
      })(),
      
      // AI Summary Components (for AI Citations tile delta calculations)
      ai_summary_components: (() => {
        const built = buildAiSummaryPayload(scoresToUse, snippetReadinessToUse, rankingAiData);
        return built.components;
      })(),
      
      // Authority Component Scores (for historical tracking and debugging)
      authority_behaviour_score: ensureNumber(scoresToUse?.authorityComponents?.behaviour),
      authority_ranking_score: ensureNumber(scoresToUse?.authorityComponents?.ranking),
      authority_backlink_score: ensureNumber(scoresToUse?.authorityComponents?.backlinks),
      authority_review_score: ensureNumber(scoresToUse?.authorityComponents?.reviews),
      
      // Segmented Authority Scores (for building historical segmented data)
      authority_by_segment: ensureJson(scoresToUse?.authority?.bySegment), // JSON object with {all, nonEducation, money}
      
      // Debug: Log authority_by_segment structure for verification
      // (This will be stored as JSON in Supabase)
      
      // GSC Data (for reference) — match client shapes: totals may live under searchData.overview only
      gsc_clicks: ensureNumber(
        searchData?.totalClicks ??
          searchData?.overview?.totalClicks ??
          searchData?.overview?.siteTotalClicks ??
          searchData?.overview?.clicks
      ),
      gsc_impressions: ensureNumber(
        searchData?.totalImpressions ??
          searchData?.overview?.totalImpressions ??
          searchData?.overview?.siteTotalImpressions ??
          searchData?.overview?.impressions
      ),
      gsc_avg_position: ensureNumber(
        searchData?.averagePosition ??
          searchData?.avgPosition ??
          searchData?.overview?.position ??
          searchData?.overview?.avgPosition
      ),
      gsc_ctr: ensureNumber(searchData?.ctr ?? searchData?.overview?.ctr),
      
      // EEAT Score and Components (for EEAT tile delta calculations)
      // Note: Domain strength is fetched separately and should be passed from client or stored separately
      // For now, we compute EEAT with available data (domainStrength will be null/50 default)
      eeat_score: (() => {
        try {
          // Helper function to clamp score to 0-100
          const clampScore = (v) => {
            if (typeof v !== 'number' || !isFinite(v)) return 50; // Default to 50 if missing
            return Math.max(0, Math.min(100, Math.round(v)));
          };
          
          // Helper to safely get number or default
          const toNum = (v) => (typeof v === 'number' && isFinite(v)) ? v : null;
          const safe50 = (v) => (typeof v === 'number' && isFinite(v)) ? v : 50;
          
          // Authority components
          const ac = scoresToUse?.authorityComponents || {};
          const behaviour = toNum(ac.behaviour);
          const reviews = toNum(ac.reviews);
          const backlinksRaw = toNum(ac.backlinks);
          // Assume backlinks are measured if backlinksRaw exists and > 0
          const hasBacklinks = backlinksRaw !== null && backlinksRaw > 0;
          const backlinks = hasBacklinks ? backlinksRaw : 50;
          
          // Local signals / NAP
          const localData = localSignalsToUse?.data || localSignalsToUse || null;
          const nap = toNum(localData?.napConsistencyScore);
          const hasLocalSignals = nap != null || localData?.knowledgePanelDetected === true || 
            (Array.isArray(localData?.locations) && localData.locations.length > 0);
          
          // Core pillar scores
          const localEntity = toNum(scoresToUse?.localEntity);
          const contentSchema = toNum(scoresToUse?.contentSchema);
          const snippetReadinessScore = typeof snippetReadinessToUse === 'number' 
            ? snippetReadinessToUse 
            : (snippetReadinessToUse?.overallScore || 0);
          const snippet = toNum(snippetReadinessScore);
          
          // Domain Strength (use actual score if provided, default to 50 if not available)
          const domainScoreRaw = domainStrengthToUse?.selfScore != null ? domainStrengthToUse.selfScore : null;
          const hasDomainStrength = domainScoreRaw !== null && typeof domainScoreRaw === 'number';
          const domainScore = hasDomainStrength ? clampScore(domainScoreRaw) : 50; // Default to 50 if not available
          
          // AI citations signal (from rankingAiData)
          let citationsTotal = 0;
          let hasAiCitations = false;
          if (rankingAiData && rankingAiData.combinedRows && Array.isArray(rankingAiData.combinedRows)) {
            citationsTotal = rankingAiData.combinedRows.reduce((sum, row) => {
              return sum + (row.ai_alan_citations_count || 0);
            }, 0);
            hasAiCitations = citationsTotal > 0;
          }
          const citationsSignal = hasAiCitations ? Math.max(0, Math.min(100, citationsTotal)) : 50;
          
          // Sub-scores (EEAT v1)
          const trustNap = (typeof nap === 'number') ? clampScore(nap) : safe50(localEntity);
          const experience = clampScore(0.5 * safe50(reviews) + 0.3 * safe50(behaviour) + 0.2 * safe50(localEntity));
          const expertise = clampScore(0.6 * safe50(contentSchema) + 0.4 * safe50(snippet));
          const authoritativeness = clampScore(0.5 * safe50(backlinks) + 0.3 * safe50(domainScore) + 0.2 * safe50(citationsSignal));
          const trustworthiness = clampScore(0.6 * trustNap + 0.4 * safe50(reviews));
          
          const eeat = clampScore(
            0.2 * experience +
            0.25 * expertise +
            0.3 * authoritativeness +
            0.25 * trustworthiness
          );
          
          return eeat;
        } catch (err) {
          console.warn('[Supabase Save] Error computing EEAT score:', err.message);
          return null;
        }
      })(),
      
      eeat_confidence: (() => {
        try {
          const ac = scoresToUse?.authorityComponents || {};
          const hasBacklinks = (ac.backlinks !== null && ac.backlinks !== undefined && ac.backlinks > 0);
          const localData = localSignalsToUse?.data || localSignalsToUse || null;
          const hasLocalSignals = localData?.napConsistencyScore != null || 
            localData?.knowledgePanelDetected === true || 
            (Array.isArray(localData?.locations) && localData.locations.length > 0);
          const hasAiCitations = rankingAiData && rankingAiData.combinedRows && 
            Array.isArray(rankingAiData.combinedRows) &&
            rankingAiData.combinedRows.some(row => (row.ai_alan_citations_count || 0) > 0);
          const hasDomainStrength = domainStrengthToUse?.selfScore != null && typeof domainStrengthToUse.selfScore === 'number';
          
          const signalCount = [hasBacklinks, hasDomainStrength, hasAiCitations, hasLocalSignals].filter(Boolean).length;
          if (signalCount >= 3) return 'High';
          if (signalCount >= 2) return 'Medium';
          return 'Low';
        } catch (err) {
          console.warn('[Supabase Save] Error computing EEAT confidence:', err.message);
          return null;
        }
      })(),
      
      eeat_subscores: (() => {
        try {
          const clampScore = (v) => {
            if (typeof v !== 'number' || !isFinite(v)) return 50;
            return Math.max(0, Math.min(100, Math.round(v)));
          };
          const toNum = (v) => (typeof v === 'number' && isFinite(v)) ? v : null;
          const safe50 = (v) => (typeof v === 'number' && isFinite(v)) ? v : 50;
          
          const ac = scoresToUse?.authorityComponents || {};
          const behaviour = toNum(ac.behaviour);
          const reviews = toNum(ac.reviews);
          const backlinksRaw = toNum(ac.backlinks);
          const backlinks = (backlinksRaw !== null && backlinksRaw > 0) ? backlinksRaw : 50;
          
          const localData = localSignalsToUse?.data || localSignalsToUse || null;
          const nap = toNum(localData?.napConsistencyScore);
          const localEntity = toNum(scoresToUse?.localEntity);
          const contentSchema = toNum(scoresToUse?.contentSchema);
          const snippetReadinessScore = typeof snippetReadinessToUse === 'number' 
            ? snippetReadinessToUse 
            : (snippetReadinessToUse?.overallScore || 0);
          const snippet = toNum(snippetReadinessScore);
          
          const domainScoreRaw = domainStrengthToUse?.selfScore != null ? domainStrengthToUse.selfScore : null;
          const domainScore = (domainScoreRaw !== null && typeof domainScoreRaw === 'number') ? clampScore(domainScoreRaw) : 50; // Default to 50 if not available
          let citationsTotal = 0;
          if (rankingAiData && rankingAiData.combinedRows && Array.isArray(rankingAiData.combinedRows)) {
            citationsTotal = rankingAiData.combinedRows.reduce((sum, row) => {
              return sum + (row.ai_alan_citations_count || 0);
            }, 0);
          }
          const citationsSignal = citationsTotal > 0 ? Math.max(0, Math.min(100, citationsTotal)) : 50;
          
          const trustNap = (typeof nap === 'number') ? clampScore(nap) : safe50(localEntity);
          const experience = clampScore(0.5 * safe50(reviews) + 0.3 * safe50(behaviour) + 0.2 * safe50(localEntity));
          const expertise = clampScore(0.6 * safe50(contentSchema) + 0.4 * safe50(snippet));
          const authoritativeness = clampScore(0.5 * safe50(backlinks) + 0.3 * safe50(domainScore) + 0.2 * safe50(citationsSignal));
          const trustworthiness = clampScore(0.6 * trustNap + 0.4 * safe50(reviews));
          
          return {
            experience: Math.round(experience),
            expertise: Math.round(expertise),
            authoritativeness: Math.round(authoritativeness),
            trustworthiness: Math.round(trustworthiness)
          };
        } catch (err) {
          console.warn('[Supabase Save] Error computing EEAT subscores:', err.message);
          return null;
        }
      })(),
      
      // Domain Strength (passed from client, fetched automatically in saveAuditToSupabase, or from latest audit in partial updates)
      domain_strength: ensureJson(domainStrengthToUse), // {selfScore, topCompetitorScore, strongerCount, competitorsCount, snapshotDate}
      
      // Business Profile Data (for historical tracking)
      local_business_schema_pages: ensureNumber(localSignalsToUse?.data?.localBusinessSchemaPages),
      nap_consistency_score: ensureNumber(localSignalsToUse?.data?.napConsistencyScore),
      ...resolveKnowledgePanelFields(localSignalsToUse, rankingAiData),
      service_areas: Array.isArray(localSignalsToUse?.data?.serviceAreas) ? localSignalsToUse.data.serviceAreas : null, // Array of service area objects
      locations: Array.isArray(localSignalsToUse?.data?.locations) ? localSignalsToUse.data.locations : null, // Array of location objects
      gbp_rating: localSignalsToUse?.data?.gbpRating !== null && localSignalsToUse?.data?.gbpRating !== undefined ? parseFloat(localSignalsToUse.data.gbpRating) : null,
      gbp_review_count: localSignalsToUse?.data?.gbpReviewCount !== null && localSignalsToUse?.data?.gbpReviewCount !== undefined ? parseInt(localSignalsToUse.data.gbpReviewCount) : null,
      
      // Backlink Metrics Data (for Authority score calculation and historical tracking)
      backlink_metrics: ensureJson(backlinkMetrics), // JSON object: {referringDomains, totalBacklinks, followRatio, nofollowRatio}
      
      // Partial write flags (set below after validation)
      is_partial: false,
      partial_reason: null,
      
      updated_at: new Date().toISOString()
    };

    // CRITICAL: Check for partial updates BEFORE guardrail check
    // Partial updates (e.g., only queryTotals, only queryPages, only topQueries) should be allowed even without other data
    const hasQueryTotalsOnly = searchData && searchData.queryTotals && 
      !scores && !schemaAudit && 
      (!searchData.queryPages || searchData.queryPages.length === 0) &&
      (!searchData.topQueries || searchData.topQueries.length === 0);
    
    const hasQueryPagesOnly = searchData && searchData.queryPages && 
      Array.isArray(searchData.queryPages) && searchData.queryPages.length > 0 &&
      !scores && !schemaAudit && 
      (!searchData.queryTotals || searchData.queryTotals.length === 0) &&
      (!searchData.topQueries || searchData.topQueries.length === 0);
    
    const hasTopQueriesOnly = searchData && searchData.topQueries && 
      Array.isArray(searchData.topQueries) && searchData.topQueries.length > 0 &&
      !scores && !schemaAudit && 
      (!searchData.queryTotals || searchData.queryTotals.length === 0) &&
      (!searchData.queryPages || searchData.queryPages.length === 0);
    
    const hasRankingAiDataOnly = rankingAiData && !scores && !schemaAudit && !searchData;
    
    const isPartialUpdate = hasQueryTotalsOnly || hasQueryPagesOnly || hasTopQueriesOnly || hasRankingAiDataOnly;

    // Persist-only: copy DFS summary rank/RDs onto this audit row when cache has them.
    // domain_rating column = DFS domain rank (NOT Moz/Ahrefs DR). No score formula change.
    // Full saves also append one domain_rank_history row after upsert (see below).
    let appliedDfsScalars = false;
    if (!isPartialUpdate) {
      try {
        const sb = createClient(supabaseUrl, supabaseKey);
        const dfsScalars = await readDfsBacklinkScalars(sb, propertyUrl);
        if (dfsScalars) {
          if (dfsScalars.domain_rating != null) auditRecord.domain_rating = dfsScalars.domain_rating;
          if (dfsScalars.referring_domains != null) auditRecord.referring_domains = dfsScalars.referring_domains;
          appliedDfsScalars = true;
          console.log(
            `[Save Audit] DFS scalars → domain_rating=${auditRecord.domain_rating} (DFS domain rank), referring_domains=${auditRecord.referring_domains}`
          );
        }
      } catch (err) {
        console.warn('[Save Audit] DFS scalar persist skipped:', err?.message || err);
      }
    }

    const appendDomainRankHistoryForSavedAudit = async (savedRows) => {
      if (!appliedDfsScalars || isPartialUpdate) return;
      try {
        const auditId = Array.isArray(savedRows) && savedRows[0]?.id ? savedRows[0].id : null;
        const sb = createClient(supabaseUrl, supabaseKey);
        const hist = await appendDomainRankHistoryFromCache(sb, {
          domainHost: normalizeDomainHost(propertyUrl),
          auditId
        });
        console.log('[Save Audit] domain_rank_history append:', hist?.inserted || 0, hist?.reason || 'ok');
      } catch (err) {
        console.warn('[Save Audit] domain_rank_history append skipped:', err?.message || err);
      }
    };

    // ---- Merge schema_pages_detail with previous run --------------------
    // Only merge when we actually have a new schema_pages_detail payload
    // (i.e. this save is a real schema audit, not a partial update).
    if (!isPartialUpdate
      && Array.isArray(auditRecord.schema_pages_detail)
      && auditRecord.schema_pages_detail.length > 0) {
      const prev = await fetchPreviousSchemaPagesDetail(
        supabaseUrl,
        process.env.SUPABASE_SERVICE_ROLE_KEY,
        auditRecord.property_url
      );
      auditRecord.schema_pages_detail = mergeSchemaPagesDetail(
        auditRecord.schema_pages_detail,
        prev.pages,
        prev.auditDate
      );

      // Keep impl_audit_snapshots (snapshot_key='qa') in lockstep with
      // schema_pages_detail. Without this, a full schema audit writes the
      // per-URL detail table but the qa snapshot (which the Traditional SEO
      // modal fallback needs) drifts until the user hits the separate
      // Implementation-tab QA gate button. See helper comment near top of
      // file for the detailed backstory.
      try {
        const qaSync = await upsertImplAuditQaSnapshot(
          supabaseUrl,
          process.env.SUPABASE_SERVICE_ROLE_KEY,
          auditRecord.property_url,
          finalSchemaAudit
        );
        if (qaSync?.saved) {
          console.log('[Save Audit] ✓ Synced impl_audit_snapshots (snapshot_key=qa) from full schema audit.');
        } else if (qaSync?.reason && qaSync.reason !== 'no_qagate') {
          console.warn(`[Save Audit] impl_audit_snapshots qa sync skipped: ${qaSync.reason}`);
        }
      } catch (err) {
        console.warn('[Save Audit] impl_audit_snapshots qa sync threw:', err?.message || err);
      }
    }

    // ---- Authority: persist total derived from 4 components (chart + pillar parity) ----
    if (scoresToUse && !isPartialUpdate) {
      const normalized = normalizeAuthorityForAuditRecord(scoresToUse, auditRecord);
      if (normalized?.authority_score != null) {
        const prevTotal = auditRecord.authority_score;
        auditRecord.authority_score = normalized.authority_score;
        if (normalized.authority_behaviour_score != null) {
          auditRecord.authority_behaviour_score = normalized.authority_behaviour_score;
          auditRecord.authority_ranking_score = normalized.authority_ranking_score;
          auditRecord.authority_backlink_score = normalized.authority_backlink_score;
          auditRecord.authority_review_score = normalized.authority_review_score;
        }
        if (prevTotal !== normalized.authority_score) {
          console.log(
            `[Save Audit] Authority aligned to components: ${prevTotal} → ${normalized.authority_score} (${normalized.source})`
          );
        }
      }

      const components = [
        auditRecord.authority_behaviour_score,
        auditRecord.authority_ranking_score,
        auditRecord.authority_backlink_score,
        auditRecord.authority_review_score,
      ];
      const hasAllComponents = components.every((v) => typeof v === 'number' && Number.isFinite(v));
      if (auditRecord.authority_score != null && hasAllComponents) {
        const check = recomputeAuthorityTotal(...components);
        if (check !== null && Math.abs(check - auditRecord.authority_score) > 1) {
          console.warn(
            `[Save Audit] Authority total corrected ${auditRecord.authority_score} → ${check} (component mismatch)`
          );
          auditRecord.authority_score = check;
        }
      } else if (auditRecord.authority_score != null && !hasAllComponents) {
        console.warn(
          '[Save Audit] ⚠ Full audit saved authority_score without all 4 component columns — trend chart may diverge'
        );
      }
    }

    // ---- Guardrails: prevent writing "null audits" and mark partials ----
    // We consider a write "invalid" (reject) if it contains no meaningful audit payload.
    // EXCEPTIONS: 
    // 1. Allow partial updates that only contain query_totals (for updating existing audits)
    // 2. Allow partial updates that only contain query_pages (for batch saves)
    // 3. Allow partial updates that only contain top_queries (for batch saves)
    // 4. Allow partial updates that only contain rankingAiData (for Ranking & AI scan)
    const hasAnyPillarScore = [
      auditRecord.visibility_score,
      auditRecord.authority_score,
      auditRecord.content_schema_score,
      auditRecord.local_entity_score,
      auditRecord.service_area_score
    ].some(v => v !== null && v !== undefined);

    const hasAnyHeavyPayload =
      auditRecord.schema_pages_detail !== null ||
      auditRecord.query_pages !== null ||
      auditRecord.gsc_timeseries !== null ||
      auditRecord.top_queries !== null ||
      (auditRecord.query_totals !== null && Array.isArray(auditRecord.query_totals) && auditRecord.query_totals.length > 0);

    const hasRankingAiData = auditRecord.ranking_ai_data !== null && 
      typeof auditRecord.ranking_ai_data === 'object' &&
      Array.isArray(auditRecord.ranking_ai_data?.combinedRows) &&
      auditRecord.ranking_ai_data.combinedRows.length > 0;

    // Allow partial updates with query_totals only, query_pages only, top_queries only, OR rankingAiData only (for updating existing audits)
    const hasQueryPagesOnlyData = hasQueryPagesOnly && 
      auditRecord.query_pages !== null && 
      Array.isArray(auditRecord.query_pages) && 
      auditRecord.query_pages.length > 0;
    
    const hasTopQueriesOnlyData = hasTopQueriesOnly && 
      auditRecord.top_queries !== null && 
      Array.isArray(auditRecord.top_queries) && 
      auditRecord.top_queries.length > 0;
    
    if (!hasAnyPillarScore && !hasAnyHeavyPayload && !hasQueryTotalsOnly && !hasQueryPagesOnlyData && !hasTopQueriesOnlyData && !hasRankingAiData) {
      console.warn('[Supabase Save] ✗ Rejecting audit write: no scores and no payload (would create null audit row)');
      return res.status(400).json({
        status: 'error',
        message: 'Rejected audit save: payload contained no scores or audit data',
        meta: { generatedAt: new Date().toISOString() }
      });
    }

    // Mark partial if critical fields are missing (but still allow saving).
    // Full audits should include schema_pages_detail + some GSC payload + core scores.
    const partialReasons = [];
    if (auditRecord.schema_pages_detail === null) partialReasons.push('schema_pages_detail missing');
    if (auditRecord.gsc_timeseries === null) partialReasons.push('gsc_timeseries missing');
    if (auditRecord.query_pages === null) partialReasons.push('query_pages missing');
    if (!hasAnyPillarScore) partialReasons.push('pillar scores missing');

    const schemaPageCountRaw = auditRecord.schema_total_pages;
    const schemaDetailCount = Array.isArray(auditRecord.schema_pages_detail)
      ? auditRecord.schema_pages_detail.length
      : 0;
    const schemaPageCount = schemaPageCountRaw || schemaDetailCount;
    if (schemaPageCount > 0 && schemaPageCount < 50) {
      partialReasons.push(`Low page count: ${schemaPageCount} pages`);
    }

    if (partialReasons.length > 0) {
      auditRecord.is_partial = true;
      auditRecord.partial_reason = partialReasons.join('; ');
      console.warn('[Supabase Save] ⚠ Marking audit as partial:', auditRecord.partial_reason);
    }

    // GSC-only saves send rankingAiData=null — never PATCH that onto audit_results (fa8067b regression).
    stripNullRankingFields(auditRecord);

    // Calculate and log payload size before sending
    const payloadJson = JSON.stringify(auditRecord);
    const payloadSizeKB = Math.round(payloadJson.length / 1024);
    console.log(`[Supabase Save] 📊 Payload size: ${payloadSizeKB}KB`);
    
    if (payloadSizeKB > 3500) {
      console.warn(`[Supabase Save] ⚠ Payload size (${payloadSizeKB}KB) is close to Vercel limit (4.5MB)`);
      // Log sizes of individual fields to help identify what's large
      const fieldSizes = {
        query_pages: auditRecord.query_pages ? Math.round(JSON.stringify(auditRecord.query_pages).length / 1024) : 0,
        schema_pages_detail: auditRecord.schema_pages_detail ? Math.round(JSON.stringify(auditRecord.schema_pages_detail).length / 1024) : 0,
        ranking_ai_data: auditRecord.ranking_ai_data ? Math.round(JSON.stringify(auditRecord.ranking_ai_data).length / 1024) : 0,
        money_pages_metrics: auditRecord.money_pages_metrics ? Math.round(JSON.stringify(auditRecord.money_pages_metrics).length / 1024) : 0,
        top_queries: auditRecord.top_queries ? Math.round(JSON.stringify(auditRecord.top_queries).length / 1024) : 0,
        gsc_timeseries: auditRecord.gsc_timeseries ? Math.round(JSON.stringify(auditRecord.gsc_timeseries).length / 1024) : 0
      };
      console.log(`[Supabase Save] 📊 Field sizes (KB):`, fieldSizes);
    }

    // Debug: Log authority_by_segment structure for verification
    if (auditRecord.authority_by_segment) {
      const segKeys = Object.keys(auditRecord.authority_by_segment);
      console.log('[Supabase Save] ✓ authority_by_segment contains segments:', segKeys);
      if (auditRecord.authority_by_segment.all) {
        const allKeys = Object.keys(auditRecord.authority_by_segment.all);
        console.log('[Supabase Save] ✓ "all" segment contains:', allKeys);
      }
      if (auditRecord.authority_by_segment.nonEducation) {
        const nonEduKeys = Object.keys(auditRecord.authority_by_segment.nonEducation);
        console.log('[Supabase Save] ✓ "nonEducation" segment contains:', nonEduKeys);
      }
      if (auditRecord.authority_by_segment.money) {
        const moneyKeys = Object.keys(auditRecord.authority_by_segment.money);
        console.log('[Supabase Save] ✓ "money" segment contains:', moneyKeys);
      }
    } else {
      console.log('[Supabase Save] ⚠ authority_by_segment is null or missing');
    }

    // Insert or update (upsert) using Supabase REST API
    // Strategy: Try to UPDATE first (PATCH), if no rows affected, then INSERT
    // This ensures only ONE record per (property_url, audit_date) combination
    // The UNIQUE constraint on (property_url, audit_date) prevents duplicates
    
    // CRITICAL: When doing a partial update (e.g., only queryTotals, only queryPages, only topQueries), 
    // only send non-null fields to prevent overwriting existing data with null values
    // (isPartialUpdate was already determined above)
    let updatePayload = auditRecord;
    
    if (isPartialUpdate) {
      // Only include fields that are being updated (non-null)
      updatePayload = {
        property_url: auditRecord.property_url,
        audit_date: auditRecord.audit_date,
        updated_at: auditRecord.updated_at
      };
      
      // Add the specific field being updated
      if (hasQueryTotalsOnly && auditRecord.query_totals && Array.isArray(auditRecord.query_totals) && auditRecord.query_totals.length > 0) {
        updatePayload.query_totals = auditRecord.query_totals;
        console.log('[Supabase Save] ⚠ Partial update detected - only updating query_totals to prevent data loss');
      } else if (hasQueryPagesOnly && auditRecord.query_pages && Array.isArray(auditRecord.query_pages) && auditRecord.query_pages.length > 0) {
        updatePayload.query_pages = auditRecord.query_pages;
        console.log('[Supabase Save] ⚠ Partial update detected - only updating query_pages to prevent data loss');
      } else if (hasTopQueriesOnly && auditRecord.top_queries && Array.isArray(auditRecord.top_queries) && auditRecord.top_queries.length > 0) {
        updatePayload.top_queries = auditRecord.top_queries;
        console.log('[Supabase Save] ⚠ Partial update detected - only updating top_queries to prevent data loss');
      } else if (hasRankingAiDataOnly && hasRankingAiData) {
        // 2026-04-22 fix: this branch was missing, so every Ranking & AI scan
        // hit isPartialUpdate=true, stripped updatePayload to just
        // {property_url, audit_date}, PATCHed nothing, and left
        // audit_results.ranking_ai_data NULL even though the scan itself
        // succeeded and keyword_rankings rows were saved. Root cause of the
        // "UI showed data but the dashboard can't find it later" symptom.
        updatePayload.ranking_ai_data = auditRecord.ranking_ai_data;
        if (auditRecord.ranking_ai_pillar_scores !== null && auditRecord.ranking_ai_pillar_scores !== undefined) {
          updatePayload.ranking_ai_pillar_scores = auditRecord.ranking_ai_pillar_scores;
        }
        if (auditRecord.surface_visibility_score != null) {
          updatePayload.surface_visibility_score = auditRecord.surface_visibility_score;
        }
        if (auditRecord.top_of_page_score != null) {
          updatePayload.top_of_page_score = auditRecord.top_of_page_score;
        }
        console.log('[Supabase Save] ✓ Partial update: persisting ranking_ai_data (' +
          (auditRecord.ranking_ai_data?.combinedRows?.length || 0) +
          ' combinedRows) + pillar scores + surface/top');
      }
    }

    // If query_pages batch arrives last, clear partial flag when all required fields exist.
    if (isPartialUpdate && hasQueryPagesOnly && updatePayload.query_pages) {
      try {
        const selectFields = [
          'schema_pages_detail',
          'gsc_timeseries',
          'visibility_score',
          'authority_score',
          'content_schema_score',
          'local_entity_score',
          'service_area_score',
          'is_partial',
          'partial_reason'
        ].join(',');
        const existingRes = await fetch(
          `${supabaseUrl}/rest/v1/audit_results?property_url=eq.${encodeURIComponent(propertyUrl)}&audit_date=eq.${auditDate}&select=${selectFields}&limit=1`,
          {
            method: 'GET',
            headers: {
              'Content-Type': 'application/json',
              'apikey': supabaseKey,
              'Authorization': `Bearer ${supabaseKey}`
            }
          }
        );
        if (existingRes.ok) {
          const existingRows = await existingRes.json().catch(() => []);
          const existing = Array.isArray(existingRows) && existingRows.length > 0 ? existingRows[0] : null;
          if (existing) {
            const hasAnyScore = [
              existing.visibility_score,
              existing.authority_score,
              existing.content_schema_score,
              existing.local_entity_score,
              existing.service_area_score
            ].some(v => v !== null && v !== undefined);
            const hasSchemaDetail = existing.schema_pages_detail !== null && existing.schema_pages_detail !== undefined;
            const hasTimeseries = existing.gsc_timeseries !== null && existing.gsc_timeseries !== undefined;
            if (hasAnyScore && hasSchemaDetail && hasTimeseries) {
              updatePayload.is_partial = false;
              updatePayload.partial_reason = null;
              console.log('[Supabase Save] ✓ Clearing partial flag after query_pages update (audit now complete)');
            }
          }
        }
      } catch (e) {
        console.warn('[Supabase Save] ⚠ Failed to clear partial flag after query_pages update:', e?.message || String(e));
      }
    }
    
    // SAFETY: Prevent partial audits from overwriting existing full audit data with nulls.
    // This can happen if you run an audit and it is missing heavy payload fields (schema_pages_detail, gsc_timeseries, query_pages),
    // which would otherwise PATCH those columns to null for the same (property_url, audit_date).
    if (!isPartialUpdate && auditRecord.is_partial === true) {
      try {
        const selectFields = [
          'is_partial',
          'partial_reason',
          // heavy payloads
          'schema_pages_detail',
          'gsc_timeseries',
          'query_pages',
          'top_queries',
          'query_totals',
          'query_pages',
          // money pages
          'money_pages_metrics',
          'money_pages_summary',
          'money_pages_behaviour_score',
          'money_segment_metrics',
          'money_page_priority_data',
          // ranking/ai
          'ranking_ai_data',
          'ranking_ai_pillar_scores',
          // core scores
          'visibility_score',
          'authority_score',
          'local_entity_score',
          'service_area_score',
          'content_schema_score',
          'brand_score',
          'ai_summary_score',
          'brand_overlay',
          // schema coverage metadata
          'schema_total_pages',
          'schema_pages_with_schema',
          'schema_coverage'
        ].join(',');

        const existingRes = await fetch(
          `${supabaseUrl}/rest/v1/audit_results?property_url=eq.${encodeURIComponent(propertyUrl)}&audit_date=eq.${auditDate}&select=${selectFields}&limit=1`,
          {
            method: 'GET',
            headers: {
              'Content-Type': 'application/json',
              'apikey': supabaseKey,
              'Authorization': `Bearer ${supabaseKey}`
            }
          }
        );

        if (existingRes.ok) {
          const existingRows = await existingRes.json().catch(() => []);
          const existing = Array.isArray(existingRows) && existingRows.length > 0 ? existingRows[0] : null;
          if (existing) {
            // Merge: keep existing values when incoming is null/undefined.
            const merged = { ...auditRecord };
            for (const [k, v] of Object.entries(existing)) {
              if (merged[k] === null || merged[k] === undefined) merged[k] = v;
            }

            // If an existing full audit exists, keep it marked as full.
            if (existing.is_partial === false) {
              merged.is_partial = false;
              merged.partial_reason = existing.partial_reason ?? null;
            }

            updatePayload = merged;
            stripNullRankingFields(updatePayload);
            console.warn('[Supabase Save] ⚠ Partial audit merge: preserved existing non-null fields to prevent data loss');
          }
        }
      } catch (e) {
        console.warn('[Supabase Save] ⚠ Partial audit merge failed (continuing with original payload):', e?.message || String(e));
      }
    }

    stripNullRankingFields(updatePayload);
    
    // First, try to update existing record
    const updateResponse = await fetch(`${supabaseUrl}/rest/v1/audit_results?property_url=eq.${encodeURIComponent(propertyUrl)}&audit_date=eq.${auditDate}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'apikey': supabaseKey,
        'Authorization': `Bearer ${supabaseKey}`,
        'Prefer': 'return=representation'
      },
      body: JSON.stringify(updatePayload)
    });
    
    let response = updateResponse;
    let isUpdate = false;
    
    if (updateResponse.ok) {
      let updateResult;
      try {
        // Read response body once
        const responseText = await updateResponse.text();
        updateResult = responseText ? JSON.parse(responseText) : [];
      } catch (parseError) {
        console.error('[Supabase Save] Error parsing update response:', parseError.message);
        updateResult = [];
      }
      
      // Check if any rows were actually updated
      if (Array.isArray(updateResult) && updateResult.length > 0) {
        console.log('[Supabase Save] ✓ Updated existing audit record for', auditDate);
        isUpdate = true;
        // Use the update result as the final result
        const finalResult = updateResult;
        await appendDomainRankHistoryForSavedAudit(finalResult);
        return res.status(200).json({
          status: 'ok',
          message: 'Audit results saved successfully',
          data: finalResult,
          meta: { generatedAt: new Date().toISOString() }
        });
      } else {
        // No existing record found
        if (isPartialUpdate && hasRankingAiDataOnly) {
          // Ranking-only scan: keyword_rankings rows are often saved first for
          // today's date before any full GSC audit exists. Insert a minimal stub
          // so ranking_ai_data + pillar scores persist (same pattern as /api/keywords/save).
          console.log('[Supabase Save] No existing record — inserting ranking-only audit stub for', auditDate);
          response = await fetch(`${supabaseUrl}/rest/v1/audit_results`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'apikey': supabaseKey,
              'Authorization': `Bearer ${supabaseKey}`,
              'Prefer': 'return=representation'
            },
            body: JSON.stringify({
              property_url: propertyUrl,
              audit_date: auditDate,
              ranking_ai_data: updatePayload.ranking_ai_data ?? auditRecord.ranking_ai_data,
              ranking_ai_pillar_scores: updatePayload.ranking_ai_pillar_scores ?? auditRecord.ranking_ai_pillar_scores ?? null,
              is_partial: true,
              partial_reason: 'ranking_ai_only'
            })
          });
        } else if (isPartialUpdate) {
          // For other partial updates, don't create a new record if it doesn't exist
          let partialType = 'topQueries';
          if (hasQueryTotalsOnly) partialType = 'queryTotals';
          else if (hasQueryPagesOnly) partialType = 'queryPages';
          else if (hasRankingAiDataOnly) partialType = 'rankingAiData';
          console.log(`[Supabase Save] ⚠ Partial update: No existing record found, skipping INSERT (${partialType} can only be added to existing audits)`);
          return res.status(404).json({
            status: 'error',
            message: `Cannot save ${partialType}: No existing audit record found. Please run a full audit first.`,
            meta: { generatedAt: new Date().toISOString() }
          });
        } else {
          console.log('[Supabase Save] No existing record found, inserting new record...');
          response = await fetch(`${supabaseUrl}/rest/v1/audit_results`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'apikey': supabaseKey,
              'Authorization': `Bearer ${supabaseKey}`,
              'Prefer': 'return=representation'
            },
            body: JSON.stringify(auditRecord)
          });
        }
      }
    } else if (updateResponse.status === 404) {
      // Record doesn't exist
      if (isPartialUpdate) {
        // For partial updates, don't create a new record if it doesn't exist
        console.log('[Supabase Save] ⚠ Partial update: Record not found, skipping INSERT (queryTotals can only be added to existing audits)');
        return res.status(404).json({
          status: 'error',
          message: 'Cannot save queryTotals: No existing audit record found. Please run a full audit first.',
          meta: { generatedAt: new Date().toISOString() }
        });
      }
      // For full audits, proceed with INSERT
      console.log('[Supabase Save] Record not found, inserting new record...');
      response = await fetch(`${supabaseUrl}/rest/v1/audit_results`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'apikey': supabaseKey,
          'Authorization': `Bearer ${supabaseKey}`,
          'Prefer': 'return=representation'
        },
        body: JSON.stringify(auditRecord)
      });
    } else {
      // Some other error from PATCH, read the error response
      let errorText = '';
      try {
        errorText = await updateResponse.text();
      } catch (e) {
        errorText = `HTTP ${updateResponse.status}: ${updateResponse.statusText}`;
      }
      
      let strippedUpdate = stripMissingColumn(updatePayload, errorText);
      let retryCount = 0;
      while (strippedUpdate && retryCount < 10) {
        console.warn(`[Supabase Save] ⚠ Missing column "${strippedUpdate.missingColumn}" detected. Retrying update without it.`);
        updatePayload = strippedUpdate.nextPayload;
        if (auditRecord[strippedUpdate.missingColumn] !== undefined) {
          delete auditRecord[strippedUpdate.missingColumn];
        }
        const retryUpdate = await fetch(`${supabaseUrl}/rest/v1/audit_results?property_url=eq.${encodeURIComponent(propertyUrl)}&audit_date=eq.${auditDate}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            'apikey': supabaseKey,
            'Authorization': `Bearer ${supabaseKey}`,
            'Prefer': 'return=representation'
          },
          body: JSON.stringify(updatePayload)
        });
        if (retryUpdate.ok) {
          const retryText = await retryUpdate.text();
          const retryResult = retryText ? JSON.parse(retryText) : [];
          if (Array.isArray(retryResult) && retryResult.length > 0) {
            console.log('[Supabase Save] ✓ Updated existing audit record after stripping missing columns');
            await appendDomainRankHistoryForSavedAudit(retryResult);
            return res.status(200).json({
              status: 'ok',
              message: 'Audit results saved successfully',
              data: retryResult,
              meta: { generatedAt: new Date().toISOString() }
            });
          }
          break;
        }
        errorText = await retryUpdate.text().catch(() => `HTTP ${retryUpdate.status}: ${retryUpdate.statusText}`);
        strippedUpdate = stripMissingColumn(updatePayload, errorText);
        retryCount += 1;
      }
      if (!strippedUpdate) {
        console.error('[Supabase Save] Update failed with status:', updateResponse.status);
        console.error('[Supabase Save] Error response:', errorText);
      }
    }

    if (!response.ok) {
      let errorText = '';
      try {
        errorText = await response.text();
      } catch (e) {
        errorText = `HTTP ${response.status}: ${response.statusText}`;
      }

      let strippedInsert = stripMissingColumn(auditRecord, errorText);
      let retryInsertCount = 0;
      while (strippedInsert && retryInsertCount < 10) {
        console.warn(`[Supabase Save] ⚠ Missing column "${strippedInsert.missingColumn}" detected. Retrying insert without it.`);
        const retryInsert = await fetch(`${supabaseUrl}/rest/v1/audit_results`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'apikey': supabaseKey,
            'Authorization': `Bearer ${supabaseKey}`,
            'Prefer': 'return=representation'
          },
          body: JSON.stringify(strippedInsert.nextPayload)
        });
        if (retryInsert.ok) {
          const retryText = await retryInsert.text();
          const retryResult = retryText ? JSON.parse(retryText) : null;
          console.log('[Supabase Save] ✓ Successfully inserted audit after stripping missing columns');
          await appendDomainRankHistoryForSavedAudit(retryResult);
          return res.status(200).json({
            status: 'ok',
            message: 'Audit results saved successfully',
            data: retryResult,
            meta: { generatedAt: new Date().toISOString() }
          });
        }
        errorText = await retryInsert.text().catch(() => errorText);
        strippedInsert = stripMissingColumn(strippedInsert.nextPayload, errorText);
        retryInsertCount += 1;
      }
      
      console.error('[Supabase Save] Error response status:', response.status);
      console.error('[Supabase Save] Error response text:', errorText);
      console.error('[Supabase Save] Request data (first 1000 chars):', JSON.stringify(auditRecord, null, 2).substring(0, 1000));
      
      // Try to parse error for better details
      let errorDetails = errorText;
      try {
        const errorJson = JSON.parse(errorText);
        errorDetails = JSON.stringify(errorJson, null, 2);
        console.error('[Supabase Save] Parsed error:', errorDetails);
      } catch (e) {
        // Not JSON, use as-is
      }
      
      return res.status(response.status).json({
        status: 'error',
        message: 'Failed to save audit results to Supabase',
        details: errorDetails,
        statusCode: response.status,
        meta: { generatedAt: new Date().toISOString() }
      });
    }

    // Read response body once
    let result;
    try {
      const responseText = await response.text();
      result = responseText ? JSON.parse(responseText) : null;
    } catch (parseError) {
      console.error('[Supabase Save] Error parsing response:', parseError.message);
      return res.status(500).json({
        status: 'error',
        message: 'Failed to parse Supabase response',
        details: parseError.message,
        meta: { generatedAt: new Date().toISOString() }
      });
    }
    if (isUpdate) {
      console.log('[Supabase Save] ✓ Successfully updated audit results (overwrote existing record)');
    } else {
      console.log('[Supabase Save] ✓ Successfully inserted new audit results');
    }

    await appendDomainRankHistoryForSavedAudit(result);

    // Prepare response first (don't block on per-date calculation)
    const responseData = {
      status: 'ok',
      message: 'Audit results saved successfully',
      data: result,
      meta: { generatedAt: new Date().toISOString() }
    };

    // Calculate money_segment_metrics per-date for the last 28 days using current audit's moneyPagePriorityData
    // This ensures all dates in the GSC window have proper metrics, even if the audit was partial
    // ALWAYS use gsc_timeseries table to get complete 28-day data (not just current audit's timeseries)
    // Run this AFTER sending response to avoid timeout
    // TEMPORARILY DISABLED - causing syntax errors, will fix in next commit
    /*
    if (moneySegmentMetrics && moneyPagePriorityData && !isPartialUpdate) {
      // Don't await - run in background after response is sent
      setImmediate(async () => {
        try {
          const allMoney = moneySegmentMetrics.allMoney || {};
          
          // Check if current metrics are valid (not all zeros)
          const hasValidMetrics = allMoney.clicks > 0 || allMoney.impressions > 0;
          
          // ALWAYS fetch from gsc_timeseries table to ensure we have all dates in the last 28 days
          // (current audit's timeseries might not include all historical dates)
          if (hasValidMetrics) {
          console.log('[Supabase Save] Fetching timeseries from gsc_timeseries table for last 28 days...');
          const currentDate = new Date(auditDate);
          const twentyEightDaysAgo = new Date(currentDate);
          twentyEightDaysAgo.setDate(twentyEightDaysAgo.getDate() - 28);
          const startDateStr = twentyEightDaysAgo.toISOString().split('T')[0];
          
          const timeseriesQuery = `${supabaseUrl}/rest/v1/gsc_timeseries?property_url=eq.${encodeURIComponent(propertyUrl)}&date=gte.${startDateStr}&date=lte.${auditDate}&select=date,clicks,impressions,ctr,position&order=date.asc`;
          const timeseriesResponse = await fetch(timeseriesQuery, {
            method: 'GET',
            headers: {
              'Content-Type': 'application/json',
              'apikey': supabaseKey,
              'Authorization': `Bearer ${supabaseKey}`
            }
          });
          
          let timeseries = [];
          if (timeseriesResponse.ok) {
            const timeseriesData = await timeseriesResponse.json();
            timeseries = timeseriesData.map(t => ({
              date: t.date,
              clicks: t.clicks || 0,
              impressions: t.impressions || 0,
              ctr: t.ctr || 0,
              position: t.position || 0
            }));
            console.log(`[Supabase Save] Fetched ${timeseries.length} dates from gsc_timeseries table (${startDateStr} to ${auditDate})`);
          } else {
            console.warn('[Supabase Save] Failed to fetch from gsc_timeseries table, will skip per-date calculation');
          }
          
          if (hasValidMetrics && timeseries.length > 0) {
          // Calculate total site-wide metrics for the current audit date from timeseries
          const currentDateData = timeseries.find(t => {
            const tsDate = t.date ? (t.date.split('T')[0]) : null;
            return tsDate === auditDate;
          });
          
          if (currentDateData && currentDateData.clicks > 0 && currentDateData.impressions > 0) {
            // Calculate proportion of money pages from current audit
            const moneyClicksProportion = allMoney.clicks > 0 ? allMoney.clicks / currentDateData.clicks : 0;
            const moneyImpressionsProportion = allMoney.impressions > 0 ? allMoney.impressions / currentDateData.impressions : 0;
            
            // Skip if proportions are invalid (would cause NaN/Infinity)
            if (moneyClicksProportion <= 0 || moneyImpressionsProportion <= 0 || 
                moneyClicksProportion > 1 || moneyImpressionsProportion > 1) {
              console.warn(`[Supabase Save] ⚠ Invalid money page proportions (clicks: ${moneyClicksProportion}, impressions: ${moneyImpressionsProportion}), skipping per-date calculation`);
            } else {
              // Calculate segment proportions from current metrics
              const segmentProportions = {
                allMoney: { clicks: 1.0, impressions: 1.0 },
                landingPages: {
                  clicks: allMoney.clicks > 0 ? (moneySegmentMetrics.landingPages?.clicks || 0) / allMoney.clicks : 0,
                  impressions: allMoney.impressions > 0 ? (moneySegmentMetrics.landingPages?.impressions || 0) / allMoney.impressions : 0
                },
                eventPages: {
                  clicks: allMoney.clicks > 0 ? (moneySegmentMetrics.eventPages?.clicks || 0) / allMoney.clicks : 0,
                  impressions: allMoney.impressions > 0 ? (moneySegmentMetrics.eventPages?.impressions || 0) / allMoney.impressions : 0
                },
                productPages: {
                  clicks: allMoney.clicks > 0 ? (moneySegmentMetrics.productPages?.clicks || 0) / allMoney.clicks : 0,
                  impressions: allMoney.impressions > 0 ? (moneySegmentMetrics.productPages?.impressions || 0) / allMoney.impressions : 0
                }
              };
              
              console.log(`[Supabase Save] Calculating per-date money_segment_metrics for ${timeseries.length} dates using proportions`);
              console.log(`[Supabase Save] Money pages proportion: ${(moneyClicksProportion * 100).toFixed(1)}% clicks, ${(moneyImpressionsProportion * 100).toFixed(1)}% impressions`);
              
              // Get all audit dates in the timeseries range
              const timeseriesDates = timeseries.map(t => t.date ? t.date.split('T')[0] : null).filter(Boolean);
              const minDate = timeseriesDates.length > 0 ? timeseriesDates[0] : null;
              const maxDate = timeseriesDates.length > 0 ? timeseriesDates[timeseriesDates.length - 1] : null;
              
              if (minDate && maxDate) {
              // Fetch all audit dates in the timeseries range
              const historyQuery = `${supabaseUrl}/rest/v1/audit_results?property_url=eq.${encodeURIComponent(propertyUrl)}&audit_date=gte.${minDate}&audit_date=lte.${maxDate}&select=audit_date,money_segment_metrics&order=audit_date.asc`;
              const historyResponse = await fetch(historyQuery, {
                method: 'GET',
                headers: {
                  'Content-Type': 'application/json',
                  'apikey': supabaseKey,
                  'Authorization': `Bearer ${supabaseKey}`
                }
              });
              
              if (historyResponse.ok) {
                const historyRecords = await historyResponse.json();
                const historyMap = new Map(historyRecords.map(r => [r.audit_date, r]));
                const updates = [];
                
                // Calculate metrics for each date in timeseries
                for (const tsPoint of timeseries) {
                  const tsDate = tsPoint.date ? tsPoint.date.split('T')[0] : null;
                  if (!tsDate) continue;
                  
                  // Skip current audit date (already saved with full calculation)
                  if (tsDate === auditDate) continue;
                  
                  // Check if this date needs updating (missing or all zeros)
                  const existingRecord = historyMap.get(tsDate);
                  let needsUpdate = false;
                  
                  if (!existingRecord) {
                    // No audit record for this date - skip (can't create audit records without full audit)
                    continue;
                  }
                  
                  let existingMetrics = existingRecord.money_segment_metrics;
                  if (typeof existingMetrics === 'string') {
                    try {
                      existingMetrics = JSON.parse(existingMetrics);
                    } catch (e) {
                      existingMetrics = null;
                    }
                  }
                  
                  const isInvalid = !existingMetrics || 
                    (existingMetrics.allMoney && existingMetrics.allMoney.clicks === 0 && existingMetrics.allMoney.impressions === 0) ||
                    (!existingMetrics.allMoney);
                  
                  if (isInvalid && tsPoint.clicks > 0) {
                    // Calculate money page metrics for this date using proportions
                    const dateMoneyClicks = Math.round(tsPoint.clicks * moneyClicksProportion);
                    const dateMoneyImpressions = Math.round(tsPoint.impressions * moneyImpressionsProportion);
                    const dateMoneyCtr = dateMoneyImpressions > 0 ? dateMoneyClicks / dateMoneyImpressions : 0;
                    
                    // Calculate segment metrics using proportions
                    const calculatedMetrics = {
                      allMoney: {
                        clicks: dateMoneyClicks,
                        impressions: dateMoneyImpressions,
                        ctr: dateMoneyCtr,
                        avgPosition: allMoney.avgPosition || 0, // Use current audit's avg position
                        behaviourScore: allMoney.behaviourScore || 0
                      },
                      landingPages: {
                        clicks: Math.round(dateMoneyClicks * segmentProportions.landingPages.clicks),
                        impressions: Math.round(dateMoneyImpressions * segmentProportions.landingPages.impressions),
                        ctr: 0,
                        avgPosition: moneySegmentMetrics.landingPages?.avgPosition || 0,
                        behaviourScore: moneySegmentMetrics.landingPages?.behaviourScore || 0
                      },
                      eventPages: {
                        clicks: Math.round(dateMoneyClicks * segmentProportions.eventPages.clicks),
                        impressions: Math.round(dateMoneyImpressions * segmentProportions.eventPages.impressions),
                        ctr: 0,
                        avgPosition: moneySegmentMetrics.eventPages?.avgPosition || 0,
                        behaviourScore: moneySegmentMetrics.eventPages?.behaviourScore || 0
                      },
                      productPages: {
                        clicks: Math.round(dateMoneyClicks * segmentProportions.productPages.clicks),
                        impressions: Math.round(dateMoneyImpressions * segmentProportions.productPages.impressions),
                        ctr: 0,
                        avgPosition: moneySegmentMetrics.productPages?.avgPosition || 0,
                        behaviourScore: moneySegmentMetrics.productPages?.behaviourScore || 0
                      }
                    };
                    
                    // Calculate CTRs for segments
                    if (calculatedMetrics.landingPages.impressions > 0) {
                      calculatedMetrics.landingPages.ctr = calculatedMetrics.landingPages.clicks / calculatedMetrics.landingPages.impressions;
                    }
                    if (calculatedMetrics.eventPages.impressions > 0) {
                      calculatedMetrics.eventPages.ctr = calculatedMetrics.eventPages.clicks / calculatedMetrics.eventPages.impressions;
                    }
                    if (calculatedMetrics.productPages.impressions > 0) {
                      calculatedMetrics.productPages.ctr = calculatedMetrics.productPages.clicks / calculatedMetrics.productPages.impressions;
                    }
                    
                    updates.push({
                      audit_date: tsDate,
                      money_segment_metrics: calculatedMetrics
                    });
                  }
                }
                
                // Batch update records (non-blocking - don't wait for completion to avoid timeout)
                if (updates.length > 0) {
                  console.log(`[Supabase Save] Queueing ${updates.length} audit date(s) for money_segment_metrics update (non-blocking)`);
                  
                  // Run updates in background without blocking the main save
                  // Limit to 10 updates at a time to avoid timeout
                  const maxUpdates = Math.min(updates.length, 10);
                  const updatesToProcess = updates.slice(0, maxUpdates);
                  
                  // Process updates without awaiting (fire and forget)
                  Promise.allSettled(
                    updatesToProcess.map(update => {
                      const updateUrl = `${supabaseUrl}/rest/v1/audit_results?property_url=eq.${encodeURIComponent(propertyUrl)}&audit_date=eq.${update.audit_date}`;
                      return fetch(updateUrl, {
                        method: 'PATCH',
                        headers: {
                          'Content-Type': 'application/json',
                          'apikey': supabaseKey,
                          'Authorization': `Bearer ${supabaseKey}`
                        },
                        body: JSON.stringify({
                          money_segment_metrics: ensureJson(update.money_segment_metrics)
                        })
                      }).then(res => {
                        if (res.ok) {
                          console.log(`[Supabase Save] ✓ Updated money_segment_metrics for ${update.audit_date}`);
                        } else {
                          console.warn(`[Supabase Save] ⚠ Failed to update ${update.audit_date}: ${res.status}`);
                        }
                      }).catch(err => {
                        console.warn(`[Supabase Save] ⚠ Error updating ${update.audit_date}: ${err.message}`);
                      });
                    })
                  ).then(() => {
                    console.log(`[Supabase Save] ✓ Completed ${updatesToProcess.length}/${updates.length} money_segment_metrics updates`);
                  });
                  
                  if (updates.length > maxUpdates) {
                    console.log(`[Supabase Save] ⚠ Limited to ${maxUpdates} updates to avoid timeout (${updates.length - maxUpdates} remaining)`);
                  }
                }
              }
            }
          }
        }
        } catch (backfillError) {
          // Don't fail the entire save if calculation fails
          console.warn('[Supabase Save] ⚠ Error during per-date calculation (non-critical):', backfillError.message);
          console.warn('[Supabase Save] Stack:', backfillError.stack);
        }
      });
    }
    */

    // Save individual keyword rows to keyword_rankings table if rankingAiData is provided
    if (rankingAiData && rankingAiData.combinedRows && Array.isArray(rankingAiData.combinedRows)) {
      try {
        console.log(`[Supabase Save] ✓ rankingAiData.combinedRows found: ${rankingAiData.combinedRows.length} rows`);
        console.log(`[Supabase Save] Saving ${rankingAiData.combinedRows.length} keyword rows to keyword_rankings table...`);
        
        // Prepare keyword rows for insertion
        const keywordRows = rankingAiData.combinedRows.map(row => {
          const kw = String(row.keyword || '').trim();
          let locationName = row.location_name ? String(row.location_name).trim() : null;
          let locationUnmapped = row.location_unmapped === true;
          if (!locationName) {
            const loc = resolveTrackingLocation(kw);
            locationName = loc.location_name;
            locationUnmapped = loc.unmapped === true;
          }
          const classInfo = resolveKeywordClass(kw);
          const keywordClass = row.keyword_class
            ? String(row.keyword_class).trim()
            : classInfo.keyword_class;
          const classUnmapped = row.keyword_class
            ? row.class_unmapped === true
            : classInfo.class_unmapped;
          return {
            audit_date: auditDate,
            property_url: String(propertyUrl).trim(),
            keyword: kw,
            location_name: locationName,
            location_unmapped: locationUnmapped,
            keyword_class: keywordClass,
            class_unmapped: classUnmapped,
            local_pack_position: row.local_pack_position !== null && row.local_pack_position !== undefined ? parseInt(row.local_pack_position) : null,
            kp_present: row.kp_present === true,
            kp_ours: row.kp_ours === true,
            featured_snippet_ours: row.featured_snippet_ours === true,
            paa_ours: row.paa_ours === true,
            serp_surface_stack: Array.isArray(row.serp_surface_stack) ? row.serp_surface_stack : null,
            best_rank_group: row.best_rank_group !== null && row.best_rank_group !== undefined ? parseInt(row.best_rank_group) : null,
            best_rank_absolute: row.best_rank_absolute !== null && row.best_rank_absolute !== undefined ? parseInt(row.best_rank_absolute) : null,
            best_url: row.best_url ? String(row.best_url).trim() : null,
            best_title: row.best_title ? String(row.best_title).trim() : null,
            search_volume: row.search_volume !== null && row.search_volume !== undefined ? parseInt(row.search_volume) : null,
            has_ai_overview: row.has_ai_overview === true,
            ai_total_citations: row.ai_total_citations !== null && row.ai_total_citations !== undefined ? parseInt(row.ai_total_citations) : null,
            ai_alan_citations_count: row.ai_alan_citations_count !== null && row.ai_alan_citations_count !== undefined ? parseInt(row.ai_alan_citations_count) : null,
            ai_alan_citations: row.ai_alan_citations ? (Array.isArray(row.ai_alan_citations) ? row.ai_alan_citations : []) : null,
            competitor_counts: row.competitor_counts ? (typeof row.competitor_counts === 'object' ? row.competitor_counts : {}) : null,
            serp_features: row.serp_features ? (typeof row.serp_features === 'object' ? row.serp_features : {}) : null,
            // New boolean fields for SERP feature coverage
            ai_overview_present_any: row.ai_overview_present_any === true || row.has_ai_overview === true,
            local_pack_present_any: row.local_pack_present_any === true || (row.serp_features && row.serp_features.local_pack === true),
            paa_present_any: row.paa_present_any === true || (row.serp_features && row.serp_features.people_also_ask === true),
            featured_snippet_present_any: row.featured_snippet_present_any === true || (row.serp_features && row.serp_features.featured_snippet === true),
            segment: row.segment ? String(row.segment).trim() : null,
            page_type: row.pageType ? String(row.pageType).trim() : null,
            demand_share: row.demand_share !== null && row.demand_share !== undefined ? parseFloat(row.demand_share) : null,
            opportunity_score: row.opportunityScore !== null && row.opportunityScore !== undefined ? parseInt(row.opportunityScore) : null,
            // Phase 1: per-engine AI citation data (google_aio + google_ai_mode)
            ai_engines: row.ai_engines && typeof row.ai_engines === 'object' ? row.ai_engines : null,
            updated_at: new Date().toISOString(),
            last_refreshed_at: new Date().toISOString()
          };
        });

        // Delete existing rows for this audit_date and property_url to avoid duplicates
        const deleteResponse = await fetch(`${supabaseUrl}/rest/v1/keyword_rankings?audit_date=eq.${auditDate}&property_url=eq.${encodeURIComponent(propertyUrl)}`, {
          method: 'DELETE',
          headers: {
            'Content-Type': 'application/json',
            'apikey': supabaseKey,
            'Authorization': `Bearer ${supabaseKey}`,
            'Prefer': 'return=representation'
          }
        });

        if (deleteResponse.ok) {
          const deletedText = await deleteResponse.text();
          const deletedCount = deletedText ? JSON.parse(deletedText).length : 0;
          console.log(`[Supabase Save] Deleted ${deletedCount} existing keyword rows for ${auditDate}`);
        }

        // Insert new rows (upsert using unique constraint on audit_date, property_url, keyword)
        const insertResponse = await fetch(`${supabaseUrl}/rest/v1/keyword_rankings`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'apikey': supabaseKey,
            'Authorization': `Bearer ${supabaseKey}`,
            'Prefer': 'return=representation,resolution=merge-duplicates'
          },
          body: JSON.stringify(keywordRows)
        });

        if (insertResponse.ok) {
          const insertedText = await insertResponse.text();
          const insertedResult = insertedText ? JSON.parse(insertedText) : [];
          console.log(`[Supabase Save] ✓ Successfully saved ${insertedResult.length} keyword rows to keyword_rankings table`);
          if (insertedResult.length !== keywordRows.length) {
            console.warn(`[Supabase Save] ⚠ WARNING: Attempted to save ${keywordRows.length} rows but only ${insertedResult.length} were inserted`);
          }

          // Auto-enqueue all competitor domains from AI citations to domain_rank_pending
          try {
            const competitorDomains = new Set();
            for (const row of rankingAiData.combinedRows) {
              if (row.competitor_counts && typeof row.competitor_counts === 'object') {
                for (const domain of Object.keys(row.competitor_counts)) {
                  const normalized = normalizeDomain(domain);
                  if (normalized) {
                    competitorDomains.add(normalized);
                  }
                }
              }
            }

            if (competitorDomains.size > 0) {
              console.log(`[Supabase Save] Enqueuing ${competitorDomains.size} competitor domains to domain_rank_pending...`);
              await enqueuePending(Array.from(competitorDomains), {
                engine: 'google',
                source: 'ranking-ai-citations'
              });
              console.log(`[Supabase Save] ✓ Successfully enqueued ${competitorDomains.size} domains for domain strength snapshots`);
            } else {
              console.log(`[Supabase Save] No competitor domains found to enqueue`);
            }
          } catch (enqueueErr) {
            console.error('[Supabase Save] ✗ Error enqueuing competitor domains:', enqueueErr.message);
            // Don't fail the entire request if enqueueing fails
          }
        } else {
          const errorText = await insertResponse.text();
          console.error(`[Supabase Save] ⚠ Failed to save keyword rows: ${insertResponse.status} - ${errorText}`);
          console.error(`[Supabase Save] ⚠ First 3 keyword rows for debugging:`, JSON.stringify(keywordRows.slice(0, 3), null, 2));
          // Don't fail the entire request if keyword rows fail to save
        }
      } catch (keywordErr) {
        console.error('[Supabase Save] ✗ Error saving keyword rows:', keywordErr.message);
        console.error('[Supabase Save] ✗ Stack trace:', keywordErr.stack);
        // Don't fail the entire request if keyword rows fail to save
      }
    } else {
      console.log(`[Supabase Save] ⚠ No rankingAiData.combinedRows found. rankingAiData exists: ${!!rankingAiData}, combinedRows exists: ${!!(rankingAiData && rankingAiData.combinedRows)}, isArray: ${Array.isArray(rankingAiData?.combinedRows)}`);
    }

    // Return response immediately (per-date calculation runs in background)
    res.status(200).json({
      status: 'ok',
      message: 'Audit results saved successfully',
      data: result,
      meta: { generatedAt: new Date().toISOString() }
    });

    // Phase 3: config integrity check after every successful audit save (non-blocking)
    setImmediate(() => {
      import('../../lib/configIntegrity/runIntegrityCheck.mjs')
        .then(({ runIntegrityCheck }) =>
          runIntegrityCheck({
            propertyUrl: propertyUrl || 'https://www.alanranger.com',
            runSource: 'audit_save',
            persist: true
          })
        )
        .then((r) => {
          console.log(`[Config Integrity] audit_save chip=${r.chipRag} findings=${r.findings?.length || 0}`);
        })
        .catch((err) => {
          console.warn('[Config Integrity] audit_save check failed:', err?.message || err);
        });
    });

    // Note: Per-date calculation continues in background (setImmediate above)
    // Don't return here - let it complete in background

  } catch (error) {
    console.error('[Supabase Save] Exception:', error.message);
    console.error('[Supabase Save] Stack:', error.stack);
    return res.status(500).json({
      status: 'error',
      message: 'Internal server error',
      details: error.message,
      meta: { generatedAt: new Date().toISOString() }
    });
  }
}

