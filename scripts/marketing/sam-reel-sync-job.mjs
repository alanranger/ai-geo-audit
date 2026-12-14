/**
 * Alan's PC: read the live Drive SAM-REEL-MASTER-PLAN.xlsx and upsert Sam reel rows.
 *   node --env-file=.env.local scripts/marketing/sam-reel-sync-job.mjs [--run-id=<id>]
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { finishRun, serviceClient } from '../../lib/marketing/store.mjs';
import { xlsxPath } from '../../lib/marketing/sam-reel-config.mjs';
import { syncSamReels } from '../../lib/marketing/sam-reel-sync.mjs';

const runId = (process.argv.find((a) => a.startsWith('--run-id=')) || '').split('=')[1] || null;

async function claim(sb) {
  if (runId) return runId;
  const { data } = await sb.from('marketing_collector_runs').select('run_id').eq('kind', 'sam-reel-sync').eq('status', 'queued').order('started_at').limit(1).maybeSingle();
  if (!data) return null;
  await sb.from('marketing_collector_runs').update({ status: 'running', host: 'alan-pc', heartbeat_at: new Date().toISOString() }).eq('run_id', data.run_id);
  return data.run_id;
}

const NOW = process.argv.includes('--now');
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const sb = serviceClient();
  const id = await claim(sb);
  if (!id && !runId && !NOW) { console.log('no sam-reel-sync job'); process.exit(0); }
  const job = id || runId;
  const beat = job ? (p) => sb.from('marketing_collector_runs').update({ heartbeat_at: new Date().toISOString(), ...p }).eq('run_id', job) : undefined;
  try {
    const file = xlsxPath();
    const out = await syncSamReels(sb, { file, onProgress: beat });
    if (job) await finishRun(sb, job, { status: 'ok', summary: out, items_done: out.reels, items_total: out.reels, checkpoint: { step: 'done' } });
    console.log(JSON.stringify(out));
  } catch (err) {
    const msg = String(err?.message || err).slice(0, 500);
    if (job) await finishRun(sb, job, { status: 'failed', error: msg }).catch(() => {});
    console.error(msg);
    process.exit(1);
  }
}
