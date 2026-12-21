/**
 * Strategy & Actions campaign layer writes (x-arp-admin-key). Nothing is sent, scheduled or published from here.
 * POST { type: 'override', event_key, event_date, event_title, event_url, promote_mode, offer_note, offer_code, offer_ends }
 *      → public.strategy_event_overrides (one row per event; set_by / set_at recorded)
 * POST { type: 'stage', campaign_key, kind, title, event_key, window_start, window_end, categories, stage }
 *      → public.strategy_campaigns (stage + appended stage_history)
 * POST { type: 'theme', title, window_start, window_end, categories } → new theme campaign at stage "proposed"
 * POST { type: 'audience', campaign_key, kind, title, window_start, window_end, audience: full_list|segments, segment_ids }
 * POST { type: 'link-send', campaign_key, sqs_email_id } → send evidence (sqs_email_id + sent_on) on a stored record,
 *      and freezes its sent audience (sent_audience: list names + count; DELIVERED person ids once collected)
 * POST { type: 'freeze-audience', campaign_key } → fills sent_audience parts still missing (write-once, never rewritten)
 * GET  ?view=gbp → Google Business Profile last post / posts in 28 days / reviews summary, read-only (lib/strategy-gbp.mjs)
 */
import { createClient } from '@supabase/supabase-js';
import { requireAdminKeyOnly } from '../../lib/api/requireAdminKeyOnly.js';
import { SIDE_STAGES, STAGES, freezeSentAudience, slug } from '../../lib/strategy-campaigns.mjs';
import { loadGbpStatus } from '../../lib/strategy-gbp.mjs';
import { enqueueForCampaignRecord } from '../../lib/marketing/collect-queue.mjs';
import { eventKeysOf } from '../../lib/marketing/placement-event.mjs';

const DEFAULT_PROPERTY = 'https://www.alanranger.com';
const SET_BY = 'Alan (dashboard, admin key)';
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MODES = ['normal', 'dont_promote', 'weekly'];
const KINDS = ['event', 'theme', 'weekly_email'];

function send(res, status, body) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.status(status).send(JSON.stringify(body));
}
function client() {
  return createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
}
const text = (v, max) => (v == null || String(v).trim() === '' ? null : String(v).trim().slice(0, max));
function dateOrNull(v, name) {
  if (v == null || v === '') return null;
  if (!DATE_RE.test(String(v))) throw new Error(`${name} must be YYYY-MM-DD`);
  return String(v);
}
function categories(v) {
  if (v == null) return null;
  if (!Array.isArray(v) || v.some((n) => !Number.isInteger(Number(n)) || Number(n) < 1 || Number(n) > 12)) throw new Error('categories must be Booking Sheet category numbers 1-12');
  return v.map(Number);
}

const setByOf = (b) => (b?.via === 'claude' ? 'Alan via Claude (admin key)' : SET_BY);

export function overrideRow(b, propertyUrl, now) {
  const key = String(b?.event_key || '');
  const date = key.split('|')[0];
  if (!DATE_RE.test(date) || key.length > 250) throw new Error('event_key must be "YYYY-MM-DD|page"');
  if (!MODES.includes(b?.promote_mode || 'normal')) throw new Error(`promote_mode must be one of ${MODES.join(', ')}`);
  return {
    property_url: propertyUrl, event_key: key, event_date: date,
    event_title: text(b.event_title, 200), event_url: text(b.event_url, 300),
    promote_mode: b.promote_mode || 'normal',
    offer_note: text(b.offer_note, 300), offer_code: text(b.offer_code, 40), offer_ends: dateOrNull(b.offer_ends, 'offer_ends'),
    set_by: setByOf(b), set_at: now, updated_at: now
  };
}

export function stageRow(b, propertyUrl, now) {
  const key = String(b?.campaign_key || '');
  if (!/^(email|event|theme)\|/.test(key) || key.length > 300) throw new Error('campaign_key must start email| / event| / theme|');
  if (!KINDS.includes(b?.kind)) throw new Error(`kind must be one of ${KINDS.join(', ')}`);
  if (![...STAGES, ...SIDE_STAGES].includes(b?.stage)) throw new Error('unknown stage');
  const evKeys = eventKeysOf(b);
  return {
    property_url: propertyUrl, campaign_key: key, kind: b.kind, title: text(b.title, 200) || key,
    event_key: text(b.event_key, 250), window_start: dateOrNull(b.window_start, 'window_start'), window_end: dateOrNull(b.window_end, 'window_end'),
    categories: categories(b.categories), stage: b.stage, set_by: SET_BY, updated_at: now,
    ...(evKeys.length ? { event_keys: evKeys } : {}),
    ...(b.stage === 'measured' && b.results && typeof b.results === 'object' ? { results_snapshot: { ...b.results, frozen_at: now } } : {})
  };
}

/** The weekly email's audience, chosen on purpose: the full list, or one or more segments. Creates the record if new. */
export function audienceRow(b, propertyUrl, now) {
  const base = stageRow({ ...b, stage: b.stage || 'proposed' }, propertyUrl, now);
  if (!['full_list', 'segments'].includes(b?.audience)) throw new Error('audience must be full_list or segments');
  const ids = b.audience === 'segments' ? (Array.isArray(b.segment_ids) ? b.segment_ids.map(String).filter(Boolean).slice(0, 20) : []) : [];
  if (b.audience === 'segments' && !ids.length) throw new Error('choose at least one segment');
  const { stage, ...rest } = base;
  return { row: { ...rest, audience: b.audience, segment_ids: ids, audience_set_at: now }, stage };
}

async function writeAudience(supabase, { row, stage }) {
  const { data: prev, error } = await supabase.from('strategy_campaigns').select('stage, stage_history').eq('property_url', row.property_url).eq('campaign_key', row.campaign_key).maybeSingle();
  if (error) throw new Error(error.message);
  const full = prev ? row : { ...row, stage, stage_history: [{ stage, at: row.updated_at, by: SET_BY, note: 'record stored when its audience was chosen' }] };
  const { error: e2 } = await supabase.from('strategy_campaigns').upsert(full, { onConflict: 'property_url,campaign_key' });
  if (e2) throw new Error(e2.message);
  return { table: 'strategy_campaigns', columns: Object.keys(full) };
}

/** Send evidence: link the Squarespace campaign that was actually sent; its send date becomes the record's sent_on. */
async function linkSend(supabase, b, propertyUrl, now) {
  const key = String(b?.campaign_key || '');
  const { data: camp, error } = await supabase.from('sqs_email_campaigns').select('email_id, sent_on, subject').eq('email_id', String(b?.sqs_email_id || '')).maybeSingle();
  if (error) throw new Error(error.message);
  if (!camp) throw new Error('that Squarespace campaign is not in the collected reports');
  const { data: prev } = await supabase.from('strategy_campaigns').select('campaign_key, event_keys').eq('property_url', propertyUrl).eq('campaign_key', key).maybeSingle();
  const keys = Array.isArray(b.event_keys) ? b.event_keys.map((k) => String(k).slice(0, 250)).slice(0, 60)
    : (prev?.event_keys?.length ? prev.event_keys : null);
  const evidence = {
    sqs_email_id: camp.email_id, sent_on: String(camp.sent_on).slice(0, 10), updated_at: now,
    ...(keys?.length ? { event_keys: keys } : {})
  };
  const write = prev
    ? supabase.from('strategy_campaigns').update(evidence).eq('property_url', propertyUrl).eq('campaign_key', key)
    : supabase.from('strategy_campaigns').insert({ ...stageRow({ ...b, stage: 'sent' }, propertyUrl, now), ...evidence, stage_history: [{ stage: 'sent', at: now, by: SET_BY, note: `send evidence linked: ${String(camp.subject || '').slice(0, 80)}` }] });
  const { error: e2 } = await write;
  if (e2) throw new Error(e2.message);
  await enqueueForCampaignRecord(supabase, { property_url: propertyUrl, campaign_key: key }, 'strategy-link-send').catch(() => {});
  const audience = await freezeSentAudience(supabase, propertyUrl, key, now).catch((e) => ({ error: e.message }));
  return { table: 'strategy_campaigns', linked: { email_id: camp.email_id, sent_on: String(camp.sent_on).slice(0, 10), subject: camp.subject }, sent_audience: audience };
}

async function writeOverride(supabase, row) {
  const { error } = await supabase.from('strategy_event_overrides').upsert(row, { onConflict: 'property_url,event_key' });
  if (error) throw new Error(error.message);
  return { table: 'strategy_event_overrides', columns: Object.keys(row) };
}

async function writeStage(supabase, row) {
  const { data: prev, error } = await supabase.from('strategy_campaigns').select('stage_history')
    .eq('property_url', row.property_url).eq('campaign_key', row.campaign_key).maybeSingle();
  if (error) throw new Error(error.message);
  const history = [...(prev?.stage_history || []), { stage: row.stage, at: row.updated_at, by: SET_BY }].slice(-50);
  const full = { ...row, stage_history: history };
  const { error: e2 } = await supabase.from('strategy_campaigns').upsert(full, { onConflict: 'property_url,campaign_key' });
  if (e2) throw new Error(e2.message);
  if (row.stage === 'sent') await enqueueForCampaignRecord(supabase, row, 'strategy-stage').catch(() => {});
  return { table: 'strategy_campaigns', columns: Object.keys(full), stage_history: history };
}

function themeBody(b) {
  const title = text(b?.title, 200);
  const start = dateOrNull(b?.window_start, 'window_start');
  if (!title || !start) throw new Error('a theme needs a title and a start date');
  return { ...b, kind: 'theme', title, stage: 'proposed', campaign_key: `theme|${slug(title)}|${start}` };
}

const HANDLERS = {
  override: (supabase, b, prop, now) => writeOverride(supabase, overrideRow(b, prop, now)),
  stage: (supabase, b, prop, now) => writeStage(supabase, stageRow(b, prop, now)),
  theme: (supabase, b, prop, now) => writeStage(supabase, stageRow(themeBody(b), prop, now)),
  audience: (supabase, b, prop, now) => writeAudience(supabase, audienceRow(b, prop, now)),
  'link-send': (supabase, b, prop, now) => linkSend(supabase, b, prop, now),
  'freeze-audience': (supabase, b, prop, now) => freezeSentAudience(supabase, prop, String(b?.campaign_key || ''), now)
};

/** GET ?view=gbp: Google Business Profile posts / reviews evidence, read-only (nothing is posted). */
async function getView(req, res) {
  if (String(req.query?.view || '') !== 'gbp') return send(res, 400, { ok: false, error: 'view must be gbp' });
  return send(res, 200, { ok: true, gbp: await loadGbpStatus() });
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') return send(res, 204, {});
  if (!['POST', 'GET'].includes(req.method)) return send(res, 405, { ok: false, error: 'Method not allowed' });
  if (!requireAdminKeyOnly(req, res, send)) return undefined;
  if (req.method === 'GET') return getView(req, res);
  const b = req.body || {};
  const run = HANDLERS[b.type];
  if (!run) return send(res, 400, { ok: false, error: 'type must be override, stage, theme, audience, link-send or freeze-audience' });
  try {
    const out = await run(client(), b, String(b.propertyUrl || DEFAULT_PROPERTY), new Date().toISOString());
    return send(res, 200, { ok: true, set_by: setByOf(b), ...out });
  } catch (err) {
    return send(res, 400, { ok: false, error: err?.message || String(err) });
  }
}
