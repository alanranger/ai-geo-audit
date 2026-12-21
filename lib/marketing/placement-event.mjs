/** Resolve event_id for placement / campaign writes (GPT supplies event_id or YYYY-MM-DD|path event_key). */
export function eventKeysOf(body) {
  const raw = body?.event_keys ?? body?.event_key ?? body?.covers;
  if (Array.isArray(raw)) return raw.map((k) => String(k).slice(0, 250)).filter(Boolean).slice(0, 60);
  if (raw) return [String(raw).slice(0, 250)];
  return [];
}

/** Dated events a step features: `YYYY-MM-DD|/path`. Moment-key covers without `|` are dropped. */
export function eventKeysFromFeatured(featured, extra = []) {
  const fromFeat = (featured || []).map((f) => f.event_key || (f.date && f.url ? `${String(f.date).slice(0, 10)}|${f.url}` : null));
  return eventKeysOf({ event_keys: [...extra, ...fromFeat] }).filter((k) => k.includes('|'));
}

export async function resolveEventId(sb, propertyUrl, { event_id, event_key } = {}) {
  if (event_id) {
    const id = String(event_id).slice(0, 200);
    const { data } = await sb.from('marketing_event_facts').select('event_id').eq('property_url', propertyUrl).eq('event_id', id).maybeSingle();
    if (data) return id;
  }
  if (!event_key) return null;
  const key = String(event_key).slice(0, 250);
  const path = key.split('|').slice(1).join('|');
  let q = sb.from('marketing_event_facts').select('event_id').eq('property_url', propertyUrl);
  q = path ? q.ilike('event_url', `%${path}%`) : q.eq('event_id', key);
  const { data } = await q.limit(1).maybeSingle();
  return data?.event_id || null;
}

export async function tagPlacementEvent(sb, propertyUrl, body, setBy) {
  const step = String(body?.step_key || '');
  const placement = String(body?.placement || '');
  if (!step || !placement) throw new Error('step_key and placement required');
  const eventId = await resolveEventId(sb, propertyUrl, body);
  if (!eventId) throw new Error('event_id or event_key must match marketing_event_facts');
  const now = new Date().toISOString();
  const { error } = await sb.from('marketing_social_placements').update({ event_id: eventId, set_by: setBy, set_at: now })
    .eq('property_url', propertyUrl).eq('step_key', step).eq('placement', placement);
  if (error) throw new Error(error.message);
  return { step_key: step, placement, event_id: eventId };
}