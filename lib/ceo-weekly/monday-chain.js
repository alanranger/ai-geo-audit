/**
 * Q1825 self-chained this cron by fetch()ing the same URL (waitUntil).
 * Vercel counts each nested hop (iad1:iad1:…) and returns 508 INFINITE_LOOP
 * after ~6. Monday stepper is the cron schedule only — never HTTP itself.
 */

export function mondayChainUrl(base) {
  return `${String(base || '').replace(/\/$/, '')}/api/cron/ceo-weekly-full-refresh`;
}

/** No-op. Next top-level cron tick continues the run. */
export async function enqueueMondayChain() {
  return null;
}
