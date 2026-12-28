/**
 * Re-fetch stored organic task ids with resolve_goto_urls=true (no new Live cost)
 * and re-parse google_aio citation slots. Dry-run unless --write.
 *
 *   node --env-file=.env.vercel.prod scripts/backfill-dfs-goto-from-task-id.mjs --days=30
 */
import { config as dotenvConfig } from 'dotenv';
import { parseSerpResult } from '../lib/keyword-ranking/parse-serp-result.js';
import { loadRedirectLookups } from '../lib/keyword-ranking/redirect-lookups.js';
import { isGoogleRedirect } from '../lib/keyword-ranking/serp-redirect-owner.js';

dotenvConfig({ path: '.env.local', quiet: true });

const PROPERTY = 'https://www.alanranger.com';
const ROOT = 'alanranger.com';
const arg = (name, dflt) => (process.argv.find((a) => a.startsWith(`--${name}=`)) || '').split('=').slice(1).join('=') || dflt;
const days = Number(arg('days', '30'));
const write = process.argv.includes('--write');

const SB_URL = process.env.SUPABASE_URL;
const SB_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const login = process.env.DATAFORSEO_API_LOGIN || process.env.DATAFORSEO_LOGIN;
const password = process.env.DATAFORSEO_API_PASSWORD || process.env.DATAFORSEO_PASSWORD;
if (!SB_URL || !SB_KEY || !login || !password) throw new Error('Missing Supabase or DFS creds');
const auth = Buffer.from(`${login}:${password}`).toString('base64');

const since = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);

async function sb(path) {
  const r = await fetch(`${SB_URL}/rest/v1/${path}`, {
    headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` },
  });
  if (!r.ok) throw new Error(`HTTP ${r.status} ${path}`);
  return r.json();
}

async function taskGetResolved(taskId) {
  const url = `https://api.dataforseo.com/v3/serp/google/organic/task_get/advanced/${taskId}?resolve_goto_urls=true`;
  const r = await fetch(url, { headers: { Authorization: `Basic ${auth}` } });
  return r.json();
}

function citeCounts(slot) {
  const cites = slot?.sample_citations || [];
  let goto = 0;
  for (const c of cites) if (isGoogleRedirect(c)) goto += 1;
  return { alan: Number(slot?.alan_citations_count || 0), total: Number(slot?.total_citations || 0), goto };
}

async function main() {
  const rows = await sb(
    `keyword_rankings?select=id,keyword,audit_date,serp_features,ai_engines`
    + `&property_url=eq.${encodeURIComponent(PROPERTY)}`
    + `&audit_date=gte.${since}`
    + `&order=audit_date.desc`
    + `&limit=500`
  );
  const lookups = await loadRedirectLookups(ROOT);
  const byDate = new Map();
  let skipped = 0;
  for (const row of rows) {
    const taskId = row.serp_features?.dfs_task_id;
    if (!taskId) {
      skipped += 1;
      continue;
    }
    const data = await taskGetResolved(taskId);
    const result = data?.tasks?.[0]?.result?.[0];
    if (!result) continue;
    const parsed = parseSerpResult(result, ROOT, lookups);
    const before = citeCounts(row.ai_engines?.google_aio);
    const after = citeCounts(parsed.ai_overview_citations);
    if (before.alan === after.alan && before.goto === after.goto) continue;
    const line = { audit_date: row.audit_date, keyword: row.keyword, before, after, taskId };
    if (!byDate.has(row.audit_date)) byDate.set(row.audit_date, []);
    byDate.get(row.audit_date).push(line);
    if (write) {
      const engines = { ...(row.ai_engines || {}), google_aio: parsed.ai_overview_citations };
      await fetch(`${SB_URL}/rest/v1/keyword_rankings?id=eq.${row.id}`, {
        method: 'PATCH',
        headers: {
          apikey: SB_KEY,
          Authorization: `Bearer ${SB_KEY}`,
          'Content-Type': 'application/json',
          Prefer: 'return=minimal',
        },
        body: JSON.stringify({ ai_engines: engines }),
      });
    }
  }
  const report = {
    since,
    write,
    rows_scanned: rows.length,
    rows_no_task_id: skipped,
    dates: [...byDate.entries()].map(([date, changes]) => ({ date, changes: changes.length, sample: changes.slice(0, 3) })),
  };
  console.log(JSON.stringify(report, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});