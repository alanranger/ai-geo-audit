/**
 * Monday refresh step completeness (Q1525): partial/capped outputs must not report ok:true.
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

const RULES = {
  schema_qa(step, result) {
    if (!result?.done) return { complete: true };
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
    return { complete: true };
  },
  ranking_ai(step, result) {
    const err = String(result?.error || '');
    if (/ranking_incomplete/.test(err)) return { complete: false, reason: err };
    return { complete: true };
  },
  silent_faults(step, result) {
    if (result?.done && result?.body?.done === false) {
      return { complete: false, reason: 'silent_faults_tick_incomplete' };
    }
    return { complete: true };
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