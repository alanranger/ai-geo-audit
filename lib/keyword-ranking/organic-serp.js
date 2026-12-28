/**
 * The only Google Organic and AI Mode request builders.
 * Organic rank uses resolve_poisoned_results. Feature blocks do not.
 * Map pack and AI Overview are not read from the poisoned-results response.
 */

export const ORGANIC_ENDPOINT = 'https://api.dataforseo.com/v3/serp/google/organic/live/advanced';
export const AI_MODE_ENDPOINT = 'https://api.dataforseo.com/v3/serp/google/ai_mode/live/advanced';
export const SERP_METHOD = 'resolve_poisoned_on_2026-11-18;resolve_goto_on_2026-12-28';

export function organicTask(fields, resolvePoisoned) {
  // Goto resolve adds ~5–10s per DFS note on Live; sample averaged +100s on AIO-expand calls.
  // Only the feature call (load_async + expand) needs it for AIO citation URLs; rank call stays false.
  const resolveGoto = fields.load_async_ai_overview === true && fields.expand_ai_overview === true;
  return {
    ...fields,
    resolve_poisoned_results: resolvePoisoned === true,
    resolve_goto_urls: resolveGoto,
  };
}

export function aiModeTask(keyword, locationName) {
  return {
    keyword,
    language_name: 'English',
    location_name: locationName || 'United Kingdom',
    device: 'desktop',
    os: 'windows',
  };
}

export async function postOrganicTasks(auth, tasks) {
  const res = await fetch(ORGANIC_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: auth.startsWith('Basic ') ? auth : `Basic ${auth}`,
    },
    body: JSON.stringify(tasks),
  });
  const data = await res.json().catch(() => null);
  return { ok: res.ok, data };
}

export async function postAiMode(auth, keyword, locationName) {
  const res = await fetch(AI_MODE_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: auth.startsWith('Basic ') ? auth : `Basic ${auth}`,
    },
    body: JSON.stringify([aiModeTask(keyword, locationName)]),
  });
  const data = await res.json().catch(() => null);
  return { ok: res.ok, data };
}
