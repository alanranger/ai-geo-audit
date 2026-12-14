/**
 * Monday Full Refresh — one policy for every step:
 * never skip dependants, retry a failed step once, send the brief with STALE
 * instead of "no report", record a run row as soon as the week starts.
 */

export const FN_LIMIT_MS = 300000;
/** Stay under half of Vercel’s 300 s cap on every tick. */
export const TICK_TARGET_MS = 120000;
export const SCHEMA_QA_PAGE_CHUNK = 50;
export const KE_PAIR_CHUNK = 80;
export const MAX_STEP_RETRIES = 1;

export function isTimeoutResult(result) {
  const err = String(result?.error || '');
  const st = Number(result?.status);
  return st === 504 || /timeout|FUNCTION_INVOCATION|timed out|aborted/i.test(err);
}

/** Last-good-data rule: a failed step must not skip later work. */
export function shouldSkipDependants() {
  return false;
}

export function shouldRetryStep(progress, stepKey, result) {
  if (!result || result.ok) return false;
  if (String(result.error || '').startsWith('Skipped')) return false;
  const n = Number(progress?.retries?.[stepKey] || 0);
  return n < MAX_STEP_RETRIES;
}

export function markRetry(progress, stepKey) {
  const retries = { ...(progress.retries || {}) };
  retries[stepKey] = Number(retries[stepKey] || 0) + 1;
  progress.retries = retries;
}

/** "No report" only when we cannot build metrics at all — never for one failed step. */
export function forceFailSafeForEmail() {
  return false;
}

export function staleStepKeys(progress) {
  return (Array.isArray(progress?.failed_keys) ? progress.failed_keys : []).filter(Boolean);
}

export function staleBannerText(keys, asOf) {
  if (!keys.length) return '';
  const when = asOf ? ` last good data ${asOf}` : '';
  return `STALE — ${keys.join(', ')} failed this week;${when} brief uses last good data.`;
}

/**
 * True when it is Monday 07:00+ UK and this week has no refresh row.
 * Cron should fire at 06:00 and 07:00 UTC so GMT and BST both hit 07:00 London.
 */
export function missingRunAlarmDue(now, hasRow) {
  if (hasRow) return false;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    weekday: 'short',
    hour: '2-digit',
    hour12: false
  }).formatToParts(now);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  if (map.weekday !== 'Mon') return false;
  return Number(map.hour) >= 7;
}
