/**
 * Weekly Monday coverage vs first-week-of-month full sweep.
 * Blogs/other can reuse a fresh checked render; money/landing always re-render.
 */

export const RENDER_CARRY_DAYS = 7;
export const GSC_STALE_DAYS = 28;
export const BROKEN_PROBE_CONCURRENCY = 4;
export const TICK_LOCK_MS = 150000;

/** Week starting on day 1–7 of the month is the monthly full sweep. */
export function isMonthlyFullSweep(weekStartYmd) {
  const day = Number(String(weekStartYmd || '').slice(8, 10));
  return day >= 1 && day <= 7;
}

export function shouldCarryForwardRender(item, prev, { weeklyCarry, nowMs, maxAgeDays = RENDER_CARRY_DAYS } = {}) {
  if (!weeklyCarry || !prev || prev.outcome !== 'checked') return false;
  const t = item?.t;
  if (t === 'money' || t === 'landing') return false;
  const age = nowMs - Date.parse(prev.checked_at);
  return Number.isFinite(age) && age >= 0 && age < maxAgeDays * 86400000;
}

export function selectGscInspectUrls(urls, cacheByUrl, { fullSweep, nowMs, staleDays = GSC_STALE_DAYS, pageTypeOf } = {}) {
  const list = Array.isArray(urls) ? urls : [];
  if (fullSweep) return list.slice();
  const typeOf = typeof pageTypeOf === 'function' ? pageTypeOf : () => 'other';
  return list.filter((u) => {
    const t = typeOf(u);
    if (t === 'money' || t === 'landing') return true;
    const row = cacheByUrl instanceof Map ? cacheByUrl.get(u) : cacheByUrl?.[u];
    if (!row) return true;
    if (row.audit_status && row.audit_status !== 'pass') return true;
    const age = nowMs - Date.parse(row.inspected_at);
    return !Number.isFinite(age) || age >= staleDays * 86400000;
  });
}

export function shouldEnqueueChain() {
  return false;
}

/** Resume a held week without re-running steps that already succeeded. */
export function stepAlreadyOk(progress, key) {
  return (progress?.steps || []).some((s) => s && s.key === key && s.ok === true);
}

export function tickLockBusy(progress, nowMs = Date.now(), maxMs = TICK_LOCK_MS) {
  const t = Date.parse(progress?.tick_lock || '');
  return Number.isFinite(t) && nowMs - t >= 0 && nowMs - t < maxMs;
}
