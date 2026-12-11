/**
 * One-URL re-audit helpers. Never attach to a running full ① (source trad_seo).
 */
import { urlKey } from '../fault-monitor/prefetch.js';
import { createRun, latestDoneTradSeoRun } from '../fault-monitor/store.js';
import { londonWeekStartYmd } from '../ceo-weekly/shared.js';

export function skipBrokenLiveFromOptions(options = {}) {
  if (options.skipBrokenLive === true) return true;
  if (options.skipBrokenLive === false) return false;
  const refreshExtractability = options.refreshExtractability === true;
  const livePageReaudit = options.livePageReaudit === true;
  const partial = Array.isArray(options.onlyRescorePageUrls)
    ? options.onlyRescorePageUrls.length > 0
    : Boolean(options.onlyRescorePageUrls);
  if (partial && livePageReaudit) return false;
  return refreshExtractability !== true;
}

export function replaceSchemaPage(pages, fresh) {
  const list = Array.isArray(pages) ? pages : [];
  if (!fresh?.url) return list.slice();
  const k = urlKey(fresh.url);
  let hit = false;
  const next = list.map((page) => {
    if (urlKey(page?.url) !== k) return page;
    hit = true;
    return { ...fresh, stale: false };
  });
  if (!hit) next.push({ ...fresh, stale: false });
  return next;
}

export function replaceQaGateRow(payload, qaRow) {
  if (!qaRow?.url) return payload;
  const stored = payload && typeof payload === 'object' ? payload : { data: { qaGate: { rows: [] } } };
  const qaGate = stored.data?.qaGate && typeof stored.data.qaGate === 'object'
    ? stored.data.qaGate
    : { rows: [] };
  const rows = Array.isArray(qaGate.rows) ? qaGate.rows : [];
  const k = urlKey(qaRow.url);
  let hit = false;
  const nextRows = rows.map((row) => {
    if (urlKey(row?.url) !== k) return row;
    hit = true;
    return qaRow;
  });
  if (!hit) nextRows.push(qaRow);
  return {
    ...stored,
    data: {
      ...(stored.data || {}),
      qaGate: { ...qaGate, rows: nextRows }
    }
  };
}

export async function persistRunIdForPageRecheck(sb) {
  const done = await latestDoneTradSeoRun(sb);
  if (done?.id) return done.id;
  const run = await createRun(sb, {
    week_start: londonWeekStartYmd(),
    source: 'page_reaudit',
    rotation_slot: 0,
    plan: [],
    pages_planned: 1,
    pages_checked: 0,
    status: 'done',
    finished_at: new Date().toISOString()
  });
  return run.id;
}

export async function persistSchemaPage(sb, page) {
  if (!page?.url) return { saved: false, reason: 'no_page' };
  const { data, error } = await sb
    .from('audit_results')
    .select('audit_date, property_url, schema_pages_detail')
    .not('schema_pages_detail', 'is', null)
    .order('audit_date', { ascending: false })
    .limit(5);
  if (error) throw new Error(`schema_page_read:${error.message}`);
  const row = (data || []).find((r) => Array.isArray(r.schema_pages_detail) && r.schema_pages_detail.length)
    || data?.[0];
  if (!row) return { saved: false, reason: 'no_audit_results' };
  const pages = Array.isArray(row.schema_pages_detail) ? row.schema_pages_detail : [];
  const next = replaceSchemaPage(pages, page);
  const { error: upErr } = await sb
    .from('audit_results')
    .update({ schema_pages_detail: next })
    .eq('property_url', row.property_url)
    .eq('audit_date', row.audit_date);
  if (upErr) throw new Error(`schema_page_save:${upErr.message}`);
  return { saved: true, property_url: row.property_url, audit_date: row.audit_date };
}

export async function persistQaRow(sb, propertyUrl, qaRow) {
  if (!qaRow?.url) return { saved: false, reason: 'no_qa_row' };
  const candidates = [];
  const raw = String(propertyUrl || 'https://www.alanranger.com').trim();
  candidates.push(raw);
  try {
    const u = new URL(raw.startsWith('http') ? raw : `https://${raw}`);
    const host = u.hostname.replace(/^www\./i, '');
    candidates.push(`https://www.${host}`, `https://${host}`, `https://www.${host}/`, `https://${host}/`);
  } catch {
    /* ignore */
  }
  let row = null;
  for (const key of [...new Set(candidates)]) {
    const { data, error } = await sb
      .from('impl_audit_snapshots')
      .select('property_url, payload')
      .eq('property_url', key)
      .eq('snapshot_key', 'qa')
      .eq('mode', 'full')
      .maybeSingle();
    if (error) throw new Error(`qa_read:${error.message}`);
    if (data) {
      row = data;
      break;
    }
  }
  if (!row) return { saved: false, reason: 'no_qa_snapshot' };
  const payload = replaceQaGateRow(row.payload, qaRow);
  const { error: upErr } = await sb
    .from('impl_audit_snapshots')
    .update({ payload, updated_at: new Date().toISOString() })
    .eq('property_url', row.property_url)
    .eq('snapshot_key', 'qa')
    .eq('mode', 'full');
  if (upErr) throw new Error(`qa_save:${upErr.message}`);
  return { saved: true, property_url: row.property_url };
}
