/**
 * Monday refresh step completeness (Q1525 / Q1905): partial/capped outputs must not report ok:true.
 */

function summarizeQaRows(rows = []) {
  const pagesChecked = rows.length;
  const blockPages = rows.filter((r) => r.status === 'block_deploy').length;
  const warningPages = rows.filter((r) => r.status === 'warning').length;
  const passPages = rows.filter((r) => r.status === 'pass').length;
  const passRate = pagesChecked > 0 ? Math.round((passPages / pagesChecked) * 100) : 0;
  return { pagesChecked, passPages, warningPages, blockPages, passRate, rows };
}

export function mergeSchemaQaGate(existing = {}, rows = []) {
  const gate = summarizeQaRows(rows);
  return {
    ...(existing && typeof existing === 'object' ? existing : {}),
    ...gate,
    rows: gate.rows
  };
}

export function assessSchemaQaSave(body, expectedTotal) {
  const saved = body?.saved?.data?.qaGate || body?.data?.qaGate || body?.qaGate;
  const pages = Number(saved?.pagesChecked);
  const rows = Array.isArray(saved?.rows) ? saved.rows.length : null;
  const expected = Number(expectedTotal) || pages;
  if (!pages || !rows) return { complete: false, reason: 'schema_qa_missing_counts' };
  if (pages !== rows) {
    return { complete: false, reason: `schema_qa_rows_mismatch:${rows}_rows_${pages}_checked` };
  }
  if (expected > 0 && pages < expected) {
    return { complete: false, reason: `schema_qa_incomplete:${pages}_of_${expected}` };
  }
  return { complete: true, reason: null, pagesChecked: pages, rows: rows };
}

export const STEP_PLAIN = {
  ga4_sync: 'Google Analytics',
  acquisition_channels: 'Acquisition channels',
  academy_refresh: 'Academy',
  trad_seo_render: 'Traditional SEO render',
  content_extractability_sync: 'Content extractability',
  revenue_sync: 'Revenue sync',
  sync_csv: 'CSV sync',
  audit_scan: 'GSC audit',
  dfs_full_index: 'Backlink index',
  dfs_summary: 'Backlink summary',
  domain_strength: 'Domain strength',
  llm_visibility: 'LLM visibility',
  gsc_url_inspection: 'GSC URL inspection',
  ranking_ai: 'Ranking & AI',
  schema_qa: 'Schema QA',
  silent_faults: 'Silent faults',
  chatgpt_ads: 'ChatGPT Ads',
  social_ig_fb: 'Instagram/Facebook',
  youtube_stats: 'YouTube',
  sqs_email: 'Squarespace email'
};

export function formatFootLine(failures, sheetWhen) {
  const when = sheetWhen
    ? new Date(sheetWhen).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London' })
    : null;
  if (!failures?.length) {
    return { ok: true, text: `✓ All data fresh${when ? ` · Booking Sheet uploaded ${when}` : ''}` };
  }
  const bits = failures.map((f) => `${f.name || STEP_PLAIN[f.key] || f.key} (${f.reason})`);
  return { ok: false, text: `⚠ Not complete: ${bits.join(' · ')}` };
}

function pass() {
  return { complete: true };
}

function fail(reason) {
  return { complete: false, reason };
}

function skipOpen(result) {
  if (!result?.done) return pass();
  return null;
}

function nowMsOf(result) {
  return Number(result?.nowMs) || Date.now();
}

function hoursAgo(iso, nowMs) {
  if (!iso) return Infinity;
  const h = (nowMs - Date.parse(iso)) / 3600000;
  return Number.isFinite(h) ? h : Infinity;
}

function named(key, reason) {
  return fail(`${STEP_PLAIN[key] || key}: ${reason}`);
}

function shortfall(key, got, expected) {
  const g = Number(got);
  const e = Number(expected);
  if (!Number.isFinite(e) || e <= 0) return null;
  if (Number.isFinite(g) && g >= e) return null;
  return named(key, `${Number.isFinite(g) ? g : 0} of ${e}`);
}

function staleStamp(key, iso, maxHours, nowMs) {
  if (!iso) return named(key, 'no timestamp');
  const h = hoursAgo(iso, nowMs);
  if (h > maxHours) {
    const days = Math.max(1, Math.round(h / 24));
    return named(key, `last sync ${days} day${days === 1 ? '' : 's'} ago`);
  }
  return null;
}

const RULES = {
  schema_qa(step, result) {
    const open = skipOpen(result);
    if (open) return open;
    const body = result.body || {};
    const expected = body.candidateTotal ?? body.total ?? body.auditPages;
    const auditPages = Number(body.auditPages);
    const qaRows = Number(body.qaRowsSaved ?? body.saved?.data?.qaGate?.rows?.length);
    if (Number.isFinite(expected) && Number.isFinite(auditPages) && auditPages < expected) {
      return { complete: false, reason: `schema_qa_incomplete:${auditPages}_of_${expected}` };
    }
    if (Number.isFinite(auditPages) && Number.isFinite(qaRows) && auditPages !== qaRows) {
      return { complete: false, reason: `schema_qa_rows_mismatch:${qaRows}_rows_${auditPages}_pages` };
    }
    const savedCheck = assessSchemaQaSave(body, expected);
    if (!savedCheck.complete && result.ok) return savedCheck;
    return pass();
  },
  ranking_ai(step, result) {
    const open = skipOpen(result);
    if (open) return open;
    const err = String(result?.error || '');
    if (/ranking_incomplete/.test(err)) return { complete: false, reason: err };
    const b = result.body || {};
    const got = b.keywords ?? b.detail?.keywords;
    if (got == null) return pass();
    return shortfall('ranking_ai', got, b.expected_keywords ?? b.summary?.totalKeywords ?? 94) || pass();
  },
  silent_faults(step, result) {
    const open = skipOpen(result);
    if (open) return open;
    if (result?.body?.mode === 'ui_noop') return pass();
    if (result?.body?.done === false) return fail('silent_faults_tick_incomplete');
    const b = result.body || {};
    return shortfall('silent_faults', b.pagesChecked ?? b.checked, b.expected ?? b.total) || pass();
  },
  ga4_sync(step, result) {
    const open = skipOpen(result);
    if (open) return open;
    const b = result.body || {};
    const miss = b.missing_days || b.metrics?.missing_days;
    if (Array.isArray(miss) && miss.length) {
      return named('ga4_sync', `no data for ${miss.join(', ')}`);
    }
    const iso = b.metrics?.captured_at || b.captured_at || b.updated_at;
    if (!iso && !b.metrics) return pass();
    return staleStamp('ga4_sync', iso, 26, nowMsOf(result)) || pass();
  },
  acquisition_channels(step, result) {
    const open = skipOpen(result);
    if (open) return open;
    const rows = result.body?.results;
    if (!Array.isArray(rows)) return pass();
    if (rows.length < 4) return named('acquisition_channels', 'missing a channel sync');
    const bad = rows.filter((r) => r && r.ok === false);
    if (bad.length) return named('acquisition_channels', `${bad.length} of 4 syncs failed`);
    return pass();
  },
  academy_refresh(step, result) {
    const open = skipOpen(result);
    if (open) return open;
    const b = result.body || {};
    if (b.ok === false || result.error) return named('academy_refresh', b.message || result.error || 'refresh failed');
    const iso = b.academy?.as_of || b.as_of;
    const asOf = b.expect_as_of || String(new Date(nowMsOf(result)).toISOString()).slice(0, 10);
    if (iso && String(iso).slice(0, 10) !== asOf) return named('academy_refresh', 'snapshot not from today');
    return pass();
  },
  trad_seo_render(step, result) {
    const open = skipOpen(result);
    if (open) return open;
    const b = result.body || {};
    const got = b.pages ?? b.pages_done ?? b.scored ?? b.rendered;
    const exp = b.total ?? b.pages_total ?? b.audit_pages ?? b.expected;
    return shortfall('trad_seo_render', got, exp) || pass();
  },
  content_extractability_sync(step, result) {
    const open = skipOpen(result);
    if (open) return open;
    const b = result.body || {};
    if (b.extractability?.ok === false || b.schemaQaSync?.ok === false) {
      return named('content_extractability_sync', b.extractability?.error || b.schemaQaSync?.error || 'sync failed');
    }
    const evalAt = b.evalLastAt || b.evalCache?.last_evaluation_at;
    const auditAt = b.auditLastSyncedAt || b.schemaAuditLastAt;
    if (evalAt && auditAt) {
      const e = Date.parse(String(evalAt));
      const a = Date.parse(String(auditAt));
      if (Number.isFinite(a) && Number.isFinite(e) && e < a) {
        return named('content_extractability_sync', 'evaluation cache older than schema audit');
      }
    }
    const got = b.rows ?? b.extractability?.rows?.length ?? b.extractability?.data?.rows?.length;
    const exp = b.expected ?? b.audit_pages;
    return shortfall('content_extractability_sync', got, exp) || pass();
  },
  revenue_sync(step, result) {
    const open = skipOpen(result);
    if (open) return open;
    const b = result.body || {};
    const sq = b.squarespace || {};
    const st = b.stripe || {};
    if (sq.ok === false || st.ok === false) return named('revenue_sync', 'Squarespace or Stripe sync failed');
    const got = Number(sq.rows ?? sq.count ?? 0) + Number(st.rows ?? st.count ?? 0);
    const exp = Number(b.expected);
    return shortfall('revenue_sync', got, exp) || pass();
  },
  sync_csv(step, result) {
    const open = skipOpen(result);
    if (open) return open;
    const b = result.body || {};
    if (b.ok === false || result.error) return named('sync_csv', result.error || b.error || 'sync failed');
    const csvAt = b.run_at || b.updated_at || b.finished_at;
    return (csvAt ? staleStamp('sync_csv', csvAt, 26, nowMsOf(result)) : null) || pass();
  },
  audit_scan(step, result) {
    const open = skipOpen(result);
    if (open) return open;
    const b = result.body || {};
    if (b.ok === false || result.error) return named('audit_scan', result.error || b.error || 'scan failed');
    return shortfall('audit_scan', b.pages ?? b.page_count, b.expected ?? b.total) || pass();
  },
  dfs_full_index(step, result) {
    const open = skipOpen(result);
    if (open) return open;
    const b = result.body || {};
    if (b.ok === false || result.error) return named('dfs_full_index', result.error || b.error || 'index failed');
    return shortfall('dfs_full_index', b.saved ?? b.rows ?? b.pages, b.expected ?? b.total) || pass();
  },
  dfs_summary(step, result) {
    const open = skipOpen(result);
    if (open) return open;
    const b = result.body || {};
    if (b.ok === false || result.error) return named('dfs_summary', result.error || b.error || 'summary failed');
    const dfsAt = b.updated_at || b.captured_at;
    return (dfsAt ? staleStamp('dfs_summary', dfsAt, 26, nowMsOf(result)) : null) || pass();
  },
  domain_strength(step, result) {
    const open = skipOpen(result);
    if (open) return open;
    const left = Number(result.body?.remaining ?? result.domain_strength?.remaining ?? 0);
    if ((result.body?.capped || left > 0) && left > 0) return named('domain_strength', `${left} batches remaining`);
    return pass();
  },
  llm_visibility(step, result) {
    const open = skipOpen(result);
    if (open) return open;
    const b = result.body || {};
    const engines = b.engines || b.meta?.engines;
    if (engines) {
      const need = ['chat_gpt', 'gemini', 'perplexity', 'claude'];
      const miss = need.filter((k) => !engines[k]);
      if (miss.length) return named('llm_visibility', `missing ${miss.join(', ')}`);
    }
    return shortfall('llm_visibility', b.prompts_done ?? b.cursor, b.prompts_total ?? b.plan_total) || pass();
  },
  gsc_url_inspection(step, result) {
    const open = skipOpen(result);
    if (open) return open;
    const b = result.body || {};
    if (b.skipped === 'no_urls') return pass();
    return shortfall('gsc_url_inspection', b.urlIndex ?? b.done_count, b.total) || pass();
  }
};

/** @returns {{ complete: boolean, reason?: string|null }} */
export function assessStepCompleteness(stepKey, result) {
  const fn = RULES[stepKey];
  if (!fn) return { complete: true };
  return fn({ key: stepKey }, result);
}

export function applyStepCompleteness(stepKey, result) {
  const c = assessStepCompleteness(stepKey, result);
  if (c.complete || result?.done === false) return result;
  return {
    ...result,
    ok: false,
    error: result?.error || c.reason || 'step_incomplete',
    completeness: c
  };
}

/** Audit helper for Q1525 reporting — steps without a rule return { complete: null }. */
export function completenessRuleFor(stepKey) {
  if (RULES[stepKey]) return RULES[stepKey].name || stepKey;
  return null;
}

export function buildStepCompletenessTable(steps = [], progress = {}) {
  return steps.map((s) => {
    const rule = completenessRuleFor(s.key);
    const synthetic = { done: true, ok: s.ok, body: s.body || {}, error: s.error };
    const assessed = rule ? assessStepCompleteness(s.key, synthetic) : { complete: null };
    return {
      key: s.key,
      ok_reported: s.ok,
      completeness_rule: rule || 'none',
      complete: assessed.complete,
      reason: assessed.reason || s.error || null
    };
  });
}