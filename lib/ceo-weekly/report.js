/**
 * Report job: gate → build metrics → snapshot → email.
 * READ-ONLY on dashboard tables; writes only ceo_weekly_* tables.
 */
import { createClient } from '@supabase/supabase-js';
import { latestRefreshGate } from './refresh.js';
import { buildCeoWeeklyMetrics } from './metrics.js';
import { renderCeoWeeklyHtml, renderFailSafeEmail, sendCeoWeeklyEmail } from './email.js';
import { ceoWeeklyPdfFilename, renderCeoWeeklyPdf } from './html-to-pdf.js';
import { loadFaultSummary } from '../fault-monitor/brief.js';
import { activeHold, markNoteSent, renderHeldNote } from './brief-hold.js';
import { recordActionsSeen } from './front-page.js';
import { saveBasisSnapshot } from './backlink-basis.js';
import {
  DEFAULT_PROPERTY, londonWeekStartYmd, CEO_REPORT_TO
} from './shared.js';

/** A held week: keep the built brief for "send anyway", send Alan the short note once. */
async function sendHeldNote(supabase, { hold, weekStart, propertyUrl, metrics, html, dryRun }) {
  await supabase.from('ceo_weekly_report_snapshots').upsert({
    week_start: weekStart, property_url: propertyUrl, metrics, html_preview: html,
    send_status: dryRun ? 'dry_run_held' : 'held', sent_at: null,
  }, { onConflict: 'week_start' });
  const note = renderHeldNote(weekStart);
  const send = await sendCeoWeeklyEmail({ subject: `CEO weekly — held while figures are checked (${weekStart})`, html: note, to: CEO_REPORT_TO, dryRun });
  if (!dryRun && send?.ok !== false) await markNoteSent(supabase, hold.id);
  return { mode: 'held', weekStart, hold_id: hold.id, failures: hold.failures, send, numbers_included: false };
}

function need(key) {
  const v = process.env[key];
  if (!v || !String(v).trim()) throw new Error(`missing_env:${key}`);
  return v;
}

export async function runCeoWeeklyReport(opts = {}) {
  const supabase = createClient(need('SUPABASE_URL'), need('SUPABASE_SERVICE_ROLE_KEY'));
  const weekStart = opts.weekStart || londonWeekStartYmd();
  const propertyUrl = opts.propertyUrl || DEFAULT_PROPERTY;
  const dryRun = opts.dryRun === true || String(opts.dryRun).toLowerCase() === 'true';
  const forceFailSafe = opts.forceFailSafe === true;
  const skipGate = opts.skipGate === true;
  const forceResend = opts.forceResend === true;

  async function logRefreshRun(extra = {}) {
    const log = opts.refreshLog;
    if (!log || typeof log !== 'object') return null;
    const row = {
      week_start: weekStart,
      status: log.status || extra.status || 'ok',
      steps: Array.isArray(log.steps) ? log.steps : [{ key: 'manual_full_refresh', ok: true }],
      finished_at: log.finished_at || new Date().toISOString(),
      error: log.error || extra.error || null,
      started_at: log.started_at || new Date().toISOString()
    };
    // Table keeps a history of runs (multiple rows per week_start) — always insert
    const { data, error } = await supabase
      .from('ceo_weekly_refresh_runs')
      .insert(row)
      .select('id, week_start, status, finished_at')
      .maybeSingle();
    if (error) throw new Error(`refresh_run_log:${error.message}`);
    return data;
  }

  // Avoid double-send on the Monday backup cron only — Full Refresh always re-sends
  if (!forceResend && !dryRun) {
    const { data: prior } = await supabase
      .from('ceo_weekly_report_snapshots')
      .select('send_status, sent_at')
      .eq('week_start', weekStart)
      .maybeSingle();
    if (prior?.send_status === 'sent' && prior?.sent_at) {
      return {
        mode: 'already_sent',
        weekStart,
        numbers_included: true,
        send: { ok: true, skipped: true, reason: 'already_sent_this_week', sent_at: prior.sent_at }
      };
    }
  }

  const hold = opts.sendAnyway === true ? null : await activeHold(supabase, weekStart);
  if (hold?.note_sent_at) {
    return { mode: 'held', weekStart, hold_id: hold.id, numbers_included: false, send: { ok: true, skipped: true, reason: 'brief_held_note_already_sent' } };
  }

  let gate = { ok: true, reason: null, run: null };
  if (!skipGate) {
    gate = await latestRefreshGate(supabase, weekStart);
  }
  if (forceFailSafe) {
    gate = { ok: false, reason: opts.failReason || 'simulated_refresh_failure', run: gate.run };
  }

  if (!gate.ok) {
    const html = renderFailSafeEmail(gate.reason, weekStart);
    const subject = `CEO weekly — refresh failed — no report (${weekStart})`;
    const pdfBuffer = await renderCeoWeeklyPdf(html);
    const send = await sendCeoWeeklyEmail({
      subject,
      html,
      to: CEO_REPORT_TO,
      dryRun,
      pdfBuffer,
      pdfFilename: ceoWeeklyPdfFilename(weekStart)
    });
    const refreshRun = await logRefreshRun({ status: 'partial', error: gate.reason });
    const { data: snap } = await supabase
      .from('ceo_weekly_report_snapshots')
      .upsert({
        week_start: weekStart,
        property_url: propertyUrl,
        metrics: { fail_safe: true, reason: gate.reason },
        html_preview: html,
        refresh_run_id: refreshRun?.id || gate.run?.id || null,
        send_status: dryRun ? 'dry_run_fail_safe' : 'sent_fail_safe',
        sent_at: dryRun ? null : new Date().toISOString()
      }, { onConflict: 'week_start' })
      .select('*')
      .single();
    return {
      mode: 'fail_safe',
      weekStart,
      gate,
      send,
      snapshot: snap,
      refresh_run: refreshRun,
      numbers_included: false
    };
  }

  const metrics = await buildCeoWeeklyMetrics(supabase, {
    weekStart,
    propertyUrl,
    asOf: opts.asOf || null
  });
  if (Array.isArray(opts.staleSteps) && opts.staleSteps.length) {
    metrics.stale_refresh_steps = opts.staleSteps;
    metrics.stale_refresh_banner = opts.staleBanner
      || `STALE — ${opts.staleSteps.join(', ')} failed this week; brief uses last good data.`;
  }
  metrics.silent_faults = await loadFaultSummary(supabase).catch((e) => ({ error: String(e?.message || e) }));
  const html = renderCeoWeeklyHtml(metrics);
  if (hold) return sendHeldNote(supabase, { hold, weekStart, propertyUrl, metrics, html, dryRun });
  const asOfLabel = (() => {
    try {
      return new Date(metrics.generated_at || Date.now()).toLocaleDateString('en-GB', {
        day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London'
      });
    } catch { return weekStart; }
  })();
  const subject = opts.subject
    || `CEO weekly health — as of ${asOfLabel}${opts.subjectSuffix ? ` ${opts.subjectSuffix}` : ''}`;
  const pdfBuffer = await renderCeoWeeklyPdf(html);
  const send = await sendCeoWeeklyEmail({
    subject,
    html,
    to: CEO_REPORT_TO,
    dryRun,
    pdfBuffer,
    pdfFilename: ceoWeeklyPdfFilename(weekStart)
  });
  const refreshRun = await logRefreshRun({ status: 'ok' });
  if (!dryRun && send?.ok !== false) {
    await recordActionsSeen(supabase, propertyUrl, weekStart, metrics.front?.card_c?.action_keys).catch(() => null);
    await saveBasisSnapshot(supabase, propertyUrl, weekStart, metrics.backlinks).catch(() => null);
  }

  const { data: snap, error } = await supabase
    .from('ceo_weekly_report_snapshots')
    .upsert({
      week_start: weekStart,
      property_url: propertyUrl,
      metrics,
      html_preview: html,
      refresh_run_id: refreshRun?.id || gate.run?.id || null,
      send_status: dryRun ? 'dry_run' : 'sent',
      sent_at: dryRun ? null : new Date().toISOString()
    }, { onConflict: 'week_start' })
    .select('id, week_start, send_status, created_at')
    .single();
  if (error) throw new Error(error.message);

  return {
    mode: 'report',
    weekStart,
    gate,
    send,
    snapshot: snap,
    refresh_run: refreshRun,
    numbers_included: true,
    revenue_truth: metrics.revenue_truth,
    has_prior_snapshot: metrics.has_prior_snapshot,
    html_bytes: html.length
  };
}
