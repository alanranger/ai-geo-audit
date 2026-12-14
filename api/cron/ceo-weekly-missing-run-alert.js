/**
 * Monday 07:00 UK — alert if no ceo_weekly_refresh_runs row exists for this week.
 * Schedule in vercel.json: 0 6,7 * * 1 (covers GMT and BST).
 */
export const config = { runtime: 'nodejs', maxDuration: 60 };

import { createClient } from '@supabase/supabase-js';
import { authoriseCron, sendJson, londonWeekStartYmd, CEO_REPORT_TO } from '../../lib/ceo-weekly/shared.js';
import { sendCeoWeeklyEmail } from '../../lib/ceo-weekly/email.js';
import { missingRunAlarmDue } from '../../lib/ceo-weekly/monday-resilience.js';

function need(key) {
  const v = process.env[key];
  if (!v || !String(v).trim()) throw new Error(`missing_env:${key}`);
  return v;
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') return sendJson(res, 200, { ok: true });
  if (!['GET', 'POST'].includes(req.method)) return sendJson(res, 405, { error: 'method_not_allowed' });
  if (!authoriseCron(req)) return sendJson(res, 401, { error: 'unauthorized' });

  const dryRun = String(req.query?.dryRun || '').toLowerCase() === 'true';
  const force = String(req.query?.force || '').toLowerCase() === 'true';
  const weekStart = String(req.query?.weekStart || '').trim() || londonWeekStartYmd();
  const now = new Date();

  try {
    const sb = createClient(need('SUPABASE_URL'), need('SUPABASE_SERVICE_ROLE_KEY'));
    const { count, error } = await sb
      .from('ceo_weekly_refresh_runs')
      .select('id', { count: 'exact', head: true })
      .eq('week_start', weekStart);
    if (error) throw new Error(error.message);
    const hasRow = Number(count) > 0;
    const due = force || missingRunAlarmDue(now, hasRow);
    if (!due) {
      return sendJson(res, 200, {
        ok: true,
        status: 'skipped',
        weekStart,
        hasRow,
        message: 'Not alarm window or row exists'
      });
    }
    const html = `<!doctype html><html><body style="font-family:Arial,sans-serif;padding:20px">
  <p><strong>CEO Monday refresh — no run row</strong> for week starting ${weekStart}.</p>
  <p>By 07:00 UK Monday there is no <code>ceo_weekly_refresh_runs</code> row. The full-refresh cron may not have started or failed before logging.</p>
  <p>Checked at ${now.toISOString()} (Europe/London alarm window).</p>
  </body></html>`;
    const send = await sendCeoWeeklyEmail({
      subject: `CEO weekly — NO refresh run logged (${weekStart})`,
      html,
      to: CEO_REPORT_TO,
      dryRun
    });
    return sendJson(res, 200, {
      ok: true,
      status: 'alert_sent',
      weekStart,
      hasRow: false,
      dryRun,
      send
    });
  } catch (err) {
    return sendJson(res, 500, { ok: false, error: err?.message || String(err) });
  }
}