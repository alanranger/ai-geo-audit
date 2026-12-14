/**
 * After a multi-tick step returns continue, start the next invocation now
 * instead of waiting for the Monday every-2-minutes cron.
 */

export function mondayChainUrl(base) {
  return `${String(base || '').replace(/\/$/, '')}/api/cron/ceo-weekly-full-refresh`;
}

export async function enqueueMondayChain({ base, headers }) {
  const url = mondayChainUrl(base);
  const p = fetch(url, { method: 'GET', headers: headers || {} }).catch(() => null);
  try {
    const mod = await import('@vercel/functions');
    if (typeof mod.waitUntil === 'function') mod.waitUntil(p);
  } catch {
    /* optional on local */
  }
  await Promise.race([p, new Promise((r) => setTimeout(r, 80))]);
  return p;
}
