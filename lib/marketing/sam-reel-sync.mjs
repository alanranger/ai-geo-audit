/**
 * Idempotent Sam reel import: one short_video asset + five placements per xlsx row.
 * Re-runs update in place. Rows past prepare are not written. Native IDs are never invented.
 */
import { upsertChunks } from './store.mjs';
import { PROP, SERIES, SET_BY, PLACEMENTS, assetKey, stepKey, xlsxPath } from './sam-reel-config.mjs';
import { readSamReelPlan } from './sam-reel-plan.mjs';

const KEEP = ['provider_id', 'provider_url', 'actual_at', 'evidence', 'public_caption', 'link_url'];
const LIVE = new Set(['scheduled', 'published', 'live_check', 'live', 'measured', 'native-scheduled']);

export function pastPrepare(prev) {
  if (!prev) return false;
  const s = String(prev.stage || 'prepare').toLowerCase();
  if (s !== 'prepare') return true;
  return LIVE.has(String(prev.platform_state || '').toLowerCase());
}

function usesOf(row) {
  const step = stepKey(row.reel_id);
  return PLACEMENTS.map((placement) => ({
    use_key: placement, channel: 'social', step_key: step, placement, planned_at: row.planned_at
  }));
}

function assetRow(row, prev, now) {
  const key = assetKey(row.reel_id);
  const uses = usesOf(row);
  return {
    property_url: PROP, asset_key: key, kind: 'video', format: 'short_video',
    title: row.title, url: prev?.url || null, status: row.built_file ? 'existing' : 'planned', reuse: true,
    purpose: prev?.purpose_source === 'set' ? prev.purpose : 'educate',
    purpose_source: prev?.purpose_source === 'set' ? 'set' : 'rule (Sam reels series)',
    uses, used_in: uses.map((u) => u.step_key),
    note: `${SERIES} ${row.reel_id} · ${row.plan_status}${row.built_file ? ` · ${row.built_file}` : ''}`,
    provider_state: prev?.provider_state || null,
    history: [...(prev?.history || []), { at: now, by: SET_BY, action: prev ? 'updated from Sam reel plan' : 'recorded from Sam reel plan', reel_id: row.reel_id, plan_status: row.plan_status }].slice(-30),
    set_by: SET_BY, set_at: now
  };
}

function editorialOf(row) {
  return {
    series: SERIES, reel_id: row.reel_id, topic: row.title, format: 'reel',
    plan_status: row.plan_status, priority: row.priority, phase: row.phase,
    source_video: row.source_video, lessons: row.lessons, start: row.start, end: row.end,
    length_s: row.length_s, built_file: row.built_file, notes: row.notes
  };
}

function placementRow(row, placement, prev, now) {
  const next = {
    property_url: PROP, step_key: stepKey(row.reel_id), placement,
    stage: 'prepare', platform_state: null, planned_at: row.planned_at, planned_tz: 'Europe/London',
    assets: { ...(prev?.assets || {}), editorial: { ...(prev?.assets?.editorial || {}), ...editorialOf(row) } },
    evidence: prev?.evidence || [], history: [...(prev?.history || []), { at: now, by: SET_BY, action: prev ? 'plan updated' : 'planned from Sam reel series' }].slice(-30),
    set_by: SET_BY, set_at: now
  };
  if (!prev) return next;
  const out = { ...next };
  for (const k of KEEP) if (prev[k] != null && prev[k] !== '') out[k] = prev[k];
  return out;
}

async function loadPrev(sb, rows) {
  const keys = rows.map((r) => assetKey(r.reel_id));
  const steps = rows.map((r) => stepKey(r.reel_id));
  const [assets, pls] = await Promise.all([
    sb.from('strategy_content_assets').select('asset_key, purpose, purpose_source, history, url, provider_state').eq('property_url', PROP).in('asset_key', keys),
    sb.from('marketing_social_placements').select('step_key, placement, stage, platform_state, provider_id, provider_url, actual_at, evidence, public_caption, link_url, assets').eq('property_url', PROP).in('step_key', steps)
  ]);
  if (assets.error) throw new Error(`strategy_content_assets: ${assets.error.message}`);
  if (pls.error) throw new Error(`marketing_social_placements: ${pls.error.message}`);
  return {
    assets: new Map((assets.data || []).map((r) => [r.asset_key, r])),
    pls: new Map((pls.data || []).map((r) => [`${r.step_key}|${r.placement}`, r]))
  };
}

export async function syncSamReels(sb, { file = xlsxPath(), now = new Date().toISOString(), onProgress } = {}) {
  const beat = onProgress || (() => {});
  await beat({ items_done: 0, items_total: 1, checkpoint: { step: 'reading live plan' } });
  const rows = readSamReelPlan(file);
  if (!rows.length) throw new Error('Sam reel plan: no reel rows');
  await beat({ items_done: 0, items_total: rows.length, checkpoint: { step: 'loading existing rows' } });
  const prev = await loadPrev(sb, rows);
  const assets = rows.map((r) => assetRow(r, prev.assets.get(assetKey(r.reel_id)), now));
  const placements = [];
  let skipped = 0;
  for (const r of rows) {
    for (const p of PLACEMENTS) {
      const was = prev.pls.get(`${stepKey(r.reel_id)}|${p}`);
      if (pastPrepare(was)) { skipped += 1; continue; }
      placements.push(placementRow(r, p, was, now));
    }
  }
  await beat({ items_done: 0, items_total: rows.length, checkpoint: { step: 'writing content records' } });
  await upsertChunks(sb, 'strategy_content_assets', assets, 'property_url,asset_key');
  await beat({ items_done: Math.round(rows.length / 2), items_total: rows.length, checkpoint: { step: 'writing deliveries' } });
  if (placements.length) await upsertChunks(sb, 'marketing_social_placements', placements, 'property_url,step_key,placement');
  const out = { reels: rows.length, assets: assets.length, placements: placements.length, skipped_live: skipped, source: file, first: rows[0]?.reel_id, first_day: rows[0]?.suggested_date };
  await beat({ items_done: rows.length, items_total: rows.length, checkpoint: { step: 'done' } });
  return out;
}
