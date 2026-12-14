import { urlKey } from '../fault-monitor/prefetch.js';
import { classifyLinkHttpStatus } from '../traditional-seo-broken-links.js';
import { BROKEN_PROBE_CONCURRENCY } from '../ceo-weekly/monday-coverage.js';

const TABLE = 'traditional_seo_broken_link_pages';

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function probe(url) {
  try {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), 12000);
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'manual',
      signal: ac.signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)', Accept: 'text/html' }
    });
    clearTimeout(t);
    if (res.status === 429) return { status: 429, kind: 'blocked' };
    return { status: res.status, kind: classifyLinkHttpStatus(res.status) };
  } catch (e) {
    return { status: 0, kind: 'unknown', error: String(e?.message || e).slice(0, 120) };
  }
}

/**
 * API reply for one broken-links tick. tickBrokenLinks' own `done` is a COUNT of pages checked this tick; it is
 * reported as `checked` so it can never overwrite the boolean `done` (a 0 count kept the Monday refresh waiting).
 */
export function brokenTickReply(runId, tick) {
  return { ok: true, run_id: runId, checked: tick.done, total: tick.total, remaining: tick.remaining, done: tick.remaining <= 0 };
}

async function probeOne(url, cache) {
  if (cache.has(url)) return cache.get(url);
  let hit = await probe(url);
  if (hit.status === 429) {
    await sleep(8000);
    hit = await probe(url);
  }
  cache.set(url, hit);
  await sleep(200);
  return hit;
}

async function probeFresh(targets, cache, deadline, concurrency = BROKEN_PROBE_CONCURRENCY) {
  const fresh = targets.filter((t) => !cache.has(t));
  let i = 0;
  const n = Math.min(concurrency, Math.max(fresh.length, 0));
  if (!n) return;
  async function worker() {
    while (i < fresh.length && Date.now() < deadline) {
      const url = fresh[i];
      i += 1;
      await probeOne(url, cache);
    }
  }
  await Promise.all(Array.from({ length: n }, worker));
}

export async function tickBrokenLinks(sb, runId, pages, { budgetMs = 180000, forceNotChecked = [] } = {}) {
  const forced = new Set(forceNotChecked);
  const cache = new Map();
  const deadline = Date.now() + budgetMs;
  let done = 0;
  for (const page of pages) {
    if (Date.now() >= deadline) break;
    const url = page.page_url;
    const targets = page.extract_row?.seoInternalLinkTargets || [];
    if (forced.has(url)) {
      await upsertBroken(sb, runId, url, 'not_checked', 'not_checked', 'Forced blocked in sample test');
      done += 1;
      continue;
    }
    if (page.outcome !== 'checked') {
      await upsertBroken(sb, runId, url, 'not_checked', 'not_checked', page.reason || 'page not checked');
      done += 1;
      continue;
    }
    if (/^carried_forward/.test(String(page.reason || ''))) {
      await upsertBroken(sb, runId, url, 'checked', 'pass', 'carried_forward');
      done += 1;
      continue;
    }
    await probeFresh(targets, cache, deadline);
    if (Date.now() >= deadline && targets.some((t) => !cache.has(t))) break;
    let broken = [];
    let blocked = 0;
    for (const t of targets) {
      const hit = cache.get(t);
      if (!hit) continue;
      if (hit.kind === 'broken') broken.push(t);
      if (hit.status === 429 || hit.status === 0) blocked += 1;
    }
    if (targets.length && blocked === targets.length) {
      await upsertBroken(sb, runId, url, 'not_checked', 'not_checked', 'Squarespace blocked link checks');
    } else if (broken.length) {
      await upsertBroken(sb, runId, url, 'checked', 'fail', `Broken: ${broken.slice(0, 3).join(', ')}`);
    } else {
      await upsertBroken(sb, runId, url, 'checked', 'pass', 'No 404/410 on same-site outbound links');
    }
    done += 1;
  }
  return { done, total: pages.length, remaining: pages.length - done };
}

async function upsertBroken(sb, runId, url, outcome, status, note) {
  const { error } = await sb.from(TABLE).upsert({
    run_id: runId,
    url_key: urlKey(url),
    page_url: url,
    checked_at: new Date().toISOString(),
    outcome,
    status,
    note
  }, { onConflict: 'run_id,url_key' });
  if (error) throw new Error(`broken_save:${error.message}`);
}

/** The most recent other run's broken-link results, carried forward for pages the current job hasn't reached. */
export async function loadPreviousBroken(sb, runId) {
  const { data, error } = await sb.from(TABLE).select('run_id, checked_at').neq('run_id', runId)
    .eq('outcome', 'checked').order('checked_at', { ascending: false }).limit(1);
  if (error) throw new Error(`broken_prev_read:${error.message}`);
  const prev = data?.[0];
  if (!prev) return null;
  return { run_id: prev.run_id, checked_at: prev.checked_at, pages: await loadBrokenPages(sb, prev.run_id) };
}

export async function loadBrokenPages(sb, runId) {
  const { data, error } = await sb.from(TABLE).select('*').eq('run_id', runId);
  if (error) throw new Error(`broken_read:${error.message}`);
  return data || [];
}
