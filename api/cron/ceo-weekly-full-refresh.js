/**
 * Unattended Monday Full Refresh — same Full-tier steps as the dashboard
 * Full Refresh button, including CEO HTML email.
 *
 * Ranking uses the same endpoints/depth as dashboard loadRankingAiData, but
 * serverless cannot keep a 90‑min browser loop. Each cron tick:
 *  - runs small SERP/AI batches (5) that fit under Vercel maxDuration
 *  - checkpoints progress after every paid batch (no re-buy on timeout)
 *  - hard-aborts Ranking after ~4.5h wall or too many continue ticks
 *
 * Schedule: every 2 min Monday UTC (was 15m — too much idle between ticks).
 */
export const config = { runtime: 'nodejs', maxDuration: 300 };

import { createClient } from '@supabase/supabase-js';
import { authoriseCron, sendJson, londonWeekStartYmd, DEFAULT_PROPERTY } from '../../lib/ceo-weekly/shared.js';
import { cronHeaders as sharedCronHeaders } from '../../lib/api/cronAuth.js';
import { runCeoWeeklyReport } from '../../lib/ceo-weekly/report.js';
import { activeHold } from '../../lib/ceo-weekly/brief-hold.js';
import {
  buildDashboardFullSteps,
  runFullStep
} from '../../lib/ceo-weekly/dashboard-full-catalog.js';
import {
  CRON_AI_BATCH_SIZE,
  CRON_SERP_BATCH_SIZE,
  CRON_TICK_BUDGET_MS,
  isHaltRequested,
  rankingTicksExceeded,
  rankingWallExceeded,
  slimRankingForPersist
} from '../../lib/ceo-weekly/monday-ranking-guards.js';
import {
  forceFailSafeForEmail,
  markRetry,
  shouldRetryStep,
  staleBannerText,
  staleStepKeys
} from '../../lib/ceo-weekly/monday-resilience.js';
import { shouldEnqueueChain, tickLockBusy } from '../../lib/ceo-weekly/monday-coverage.js';
import { enqueueMondayChain } from '../../lib/ceo-weekly/monday-chain.js';

const FLAG_KEY = 'ceo_monday_full_refresh';

function need(key) {
  const v = process.env[key];
  if (!v || !String(v).trim()) throw new Error(`missing_env:${key}`);
  return v;
}

function baseUrl(req) {
  return (
    process.env.CEO_WEEKLY_BASE_URL
    || (process.env.VERCEL_PROJECT_PRODUCTION_URL && `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`)
    || (process.env.VERCEL_URL && `https://${process.env.VERCEL_URL}`)
    || (req.headers?.host && `https://${req.headers.host}`)
    || 'https://ai-geo-audit.vercel.app'
  ).replace(/\/$/, '');
}

const cronHeaders = sharedCronHeaders;

/** End state: sent, held by the sense-check (Alan got the short note), or failed. */
export function finalOutcome(progress) {
  const partial = progress.failed_keys.length ? `partial:${progress.failed_keys.join(',')}` : null;
  if (progress.email_sent) return { state: 'done', error: null, runStatus: partial ? 'partial' : 'ok', runError: partial };
  if (progress.email_held) return { state: 'held', error: 'brief_held_by_sense_check', runStatus: 'held', runError: 'brief_held_by_sense_check' };
  return { state: 'failed', error: 'full_refresh_email_failed', runStatus: 'partial', runError: 'full_refresh_email_failed' };
}

function emptyProgress(weekStart) {
  return {
    week_start: weekStart,
    step_index: 0,
    steps: [],
    failed_keys: [],
    email_sent: false,
    cancelled: false,
    ranking: null,
    ranking_started_at: null,
    domain_strength: null,
    gsc: null,
    silent_faults: null,
    trad_seo_render: null,
    trad_seo_broken: null,
    trad_seo_render_done_id: null,
    schema_qa: null,
    trad_seo_full: null,
    ke: null,
    retries: {},
    multi_ticks: 0
  };
}

async function loadState(sb) {
  const { data } = await sb
    .from('system_maintenance_state')
    .select('*')
    .eq('key', FLAG_KEY)
    .maybeSingle();
  return data || null;
}

async function saveState(sb, patch) {
  const now = new Date().toISOString();
  const row = { key: FLAG_KEY, updated_at: now, ...patch };
  const { error } = await sb.from('system_maintenance_state').upsert(row, { onConflict: 'key' });
  if (error) throw new Error(error.message);
  return row;
}

function readProgress(state, weekStart) {
  const details = state?.last_details;
  if (details && typeof details === 'object' && details.week_start === weekStart) return details;
  return null;
}

function abortRankingResult(reason) {
  return {
    ok: false,
    done: true,
    status: 200,
    ms: 0,
    body: { aborted: true, reason },
    error: reason,
    ranking: null
  };
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') return sendJson(res, 200, { ok: true });
  if (!['GET', 'POST'].includes(req.method)) return sendJson(res, 405, { error: 'method_not_allowed' });
  if (!authoriseCron(req)) return sendJson(res, 401, { error: 'unauthorized' });

  const sb = createClient(need('SUPABASE_URL'), need('SUPABASE_SERVICE_ROLE_KEY'));
  const weekStart = londonWeekStartYmd();
  const propertyUrl = String(req.query?.propertyUrl || DEFAULT_PROPERTY).trim();
  const base = baseUrl(req);
  const headers = cronHeaders();
  const allSteps = buildDashboardFullSteps(propertyUrl);
  const forceRestart = String(req.query?.restart || '').toLowerCase() === 'true';
  const cancelQuery = String(req.query?.cancel || '').toLowerCase() === 'true';
  const forceFullSweep = String(req.query?.fullSweep || '').toLowerCase() === 'true';

  try {
    const state = await loadState(sb);
    let progress = forceRestart
      ? emptyProgress(weekStart)
      : (readProgress(state, weekStart) || emptyProgress(weekStart));
    if (!Array.isArray(progress.failed_keys)) progress.failed_keys = [];
    if (forceFullSweep) progress.force_full_sweep = true;

    if (!forceRestart && tickLockBusy(progress)) {
      return sendJson(res, 200, { ok: true, status: 'already_running', weekStart, progress });
    }
    progress.tick_lock = new Date().toISOString();

    if (progress.email_held && !progress.email_sent && !forceRestart) {
      const hold = await activeHold(sb, weekStart);
      if (!hold) {
        progress.email_held = false;
        const emailIdx = allSteps.findIndex((s) => s.key === 'ceo_weekly_email');
        if (emailIdx >= 0) {
          progress.step_index = emailIdx;
          progress.steps = (progress.steps || []).filter((s) => s.key !== 'ceo_weekly_email');
        }
        await saveState(sb, {
          state: 'running',
          finished_at: null,
          last_error: null,
          last_details: progress
        });
      }
    }

    if (cancelQuery) {
      progress.cancelled = true;
      progress.ranking = null;
      await saveState(sb, {
        state: 'cancelled',
        finished_at: new Date().toISOString(),
        last_error: 'cancelled_via_query',
        last_details: progress
      });
      return sendJson(res, 200, { ok: true, status: 'cancelled', weekStart, progress });
    }

    if (isHaltRequested(state, progress, { forceRestart, cancelQuery: false })) {
      return sendJson(res, 200, {
        ok: true,
        status: progress.cancelled ? 'cancelled' : 'already_done',
        weekStart,
        progress
      });
    }

    if (!forceRestart && progress.step_index >= allSteps.length && !progress.email_sent && !progress.email_held) {
      progress.step_index = allSteps.length - 1;
      progress.steps = (progress.steps || []).filter((s) => s.key !== 'ceo_weekly_email');
    }

    const startedAt = progress.step_index === 0
      ? new Date().toISOString()
      : (state?.started_at || new Date().toISOString());
    await saveState(sb, {
      state: 'running',
      started_at: startedAt,
      finished_at: null,
      last_error: null,
      last_details: progress
    });
    if (progress.step_index === 0 && !progress.run_row_started) {
      progress.run_row_started = true;
      await sb.from('ceo_weekly_refresh_runs').insert({
        week_start: weekStart,
        status: 'running',
        steps: [],
        finished_at: null,
        error: null,
        started_at: startedAt
      });
    }

    let ran = 0;
    const maxPerTick = 4;

    while (progress.step_index < allSteps.length && ran < maxPerTick) {
      const step = allSteps[progress.step_index];
      if (ran > 0 && !step.light) break;

      let result;

      if (step.key === 'ranking_ai' && rankingWallExceeded(progress)) {
        result = abortRankingResult('ranking_aborted_wall_clock_90m');
      } else if (step.key === 'ranking_ai' && rankingTicksExceeded(progress)) {
        result = abortRankingResult('ranking_aborted_max_ticks');
      } else if (step.kind === 'email') {
        const staleKeys = staleStepKeys(progress);
        const partial = staleKeys.length > 0;
        const report = await runCeoWeeklyReport({
          weekStart,
          propertyUrl,
          skipGate: true,
          forceResend: true,
          forceFailSafe: forceFailSafeForEmail(),
          staleSteps: staleKeys,
          staleBanner: staleBannerText(staleKeys, weekStart),
          dryRun: false,
          refreshLog: {
            source: 'monday_full_refresh_cron',
            status: partial ? 'partial' : 'ok',
            steps: progress.steps,
            finished_at: new Date().toISOString(),
            error: partial ? `stale_steps:${staleKeys.join(',')}` : null
          }
        });
        const held = report?.mode === 'held';
        const ok = held || ['report', 'already_sent', 'fail_safe'].includes(report?.mode);
        result = {
          ok,
          done: true,
          status: 200,
          ms: null,
          body: report,
          error: report?.mode === 'fail_safe' ? (report?.gate?.reason || 'fail_safe') : null
        };
        if (held) progress.email_held = true;
        else if (ok) progress.email_sent = true;
      } else {
        if (step.key === 'ranking_ai' && !progress.ranking_started_at) {
          progress.ranking_started_at = new Date().toISOString();
        }
        result = await runFullStep(step, {
          base,
          headers,
          propertyUrl,
          progress,
          rankingBudgetMs: CRON_TICK_BUDGET_MS,
          rankingSerpBatchSize: CRON_SERP_BATCH_SIZE,
          rankingAiBatchSize: CRON_AI_BATCH_SIZE,
          onRankingProgress: async (rankingState) => {
            progress.ranking = slimRankingForPersist(rankingState);
            await saveState(sb, {
              state: 'running',
              last_details: progress,
              last_error: null
            });
          }
        });
      }

      if (result.ranking) progress.ranking = slimRankingForPersist(result.ranking);
      if (result.domain_strength) progress.domain_strength = result.domain_strength;
      if (result.gsc) progress.gsc = result.gsc;
      if (result.silent_faults) progress.silent_faults = result.silent_faults;
      if (result.trad_seo_render) progress.trad_seo_render = result.trad_seo_render;
      if (result.trad_seo_broken) progress.trad_seo_broken = result.trad_seo_broken;
      if (result.brief_gate) progress.brief_gate = result.brief_gate;
      if (result.schema_qa !== undefined) progress.schema_qa = result.schema_qa;
      if (result.trad_seo_full !== undefined) progress.trad_seo_full = result.trad_seo_full;
      if (result.ke !== undefined) progress.ke = result.ke;

      const stepDone = result.done !== false;
      if (stepDone && !result.ok && shouldRetryStep(progress, step.key, result)) {
        markRetry(progress, step.key);
        progress.tick_lock = null;
        await saveState(sb, { state: 'running', last_details: progress, last_error: null });
        await enqueueMondayChain({ base, headers });
        return sendJson(res, 200, {
          ok: true,
          status: 'retry',
          weekStart,
          next_step: step.key,
          progress,
          retry: progress.retries?.[step.key] || 1
        });
      }
      if (stepDone) {
        progress.multi_ticks = 0;
        progress.steps.push({
          key: step.key,
          ok: !!result.ok,
          status: result.status,
          ms: result.ms,
          error: result.error || null,
          at: new Date().toISOString()
        });
        const err = String(result.error || '');
        if (!result.ok && !err.startsWith('Skipped')) {
          progress.failed_keys.push(step.key);
        }
        if (step.key === 'ranking_ai') {
          // Incomplete ranking must not clear as a clean success — leave failed_keys marked.
          if (result.ok) {
            progress.ranking = null;
            progress.ranking_started_at = null;
          } else if (String(result.error || '').startsWith('ranking_incomplete')) {
            progress.ranking = null;
            progress.ranking_started_at = null;
            progress.ranking_incomplete = true;
          }
        }
        if (step.key === 'domain_strength') progress.domain_strength = null;
        if (step.key === 'gsc_url_inspection') progress.gsc = null;
        if (step.key === 'schema_qa') progress.schema_qa = null;
        if (step.key === 'content_extractability_sync') progress.trad_seo_full = null;
        if (step.key === 'ke_topup') progress.ke = null;
        if (step.key === 'silent_faults') progress.silent_faults = null;
        if (step.key === 'trad_seo_render') {
          progress.trad_seo_render_done_id = progress.trad_seo_render?.runId || result.body?.run_id || progress.trad_seo_render_done_id;
          progress.trad_seo_render = null;
        }
        if (step.key === 'trad_seo_broken_links') progress.trad_seo_broken = null;
        progress.step_index += 1;
        ran += 1;
      } else {
        progress.multi_ticks = (progress.multi_ticks || 0) + 1;
        progress.tick_lock = null;
        await saveState(sb, { state: 'running', last_details: progress, last_error: null });
        if (shouldEnqueueChain(result)) await enqueueMondayChain({ base, headers });
        return sendJson(res, 200, {
          ok: true,
          status: 'continue',
          weekStart,
          next_step: step.key,
          progress,
          tick: result.body || null
        });
      }

      await saveState(sb, { state: 'running', last_details: progress, last_error: null });
      if (!step.light) break;
    }

    const done = progress.step_index >= allSteps.length;
    progress.tick_lock = null;
    if (done) {
      const outcome = finalOutcome(progress);
      await saveState(sb, {
        state: outcome.state,
        finished_at: new Date().toISOString(),
        last_success_at: progress.email_sent ? new Date().toISOString() : state?.last_success_at || null,
        last_details: progress,
        last_error: outcome.error
      });
      const runPatch = {
        week_start: weekStart,
        status: outcome.runStatus,
        steps: progress.steps,
        finished_at: new Date().toISOString(),
        error: outcome.runError
      };
      const { data: openRun } = await sb
        .from('ceo_weekly_refresh_runs')
        .select('id')
        .eq('week_start', weekStart)
        .is('finished_at', null)
        .limit(1)
        .maybeSingle();
      if (openRun?.id) {
        await sb.from('ceo_weekly_refresh_runs').update(runPatch).eq('id', openRun.id);
      } else {
        await sb.from('ceo_weekly_refresh_runs').insert({ ...runPatch, started_at: startedAt });
      }
    }

    if (!done) {
      await saveState(sb, { state: 'running', last_details: progress, last_error: null });
      await enqueueMondayChain({ base, headers });
    }
    return sendJson(res, 200, {
      ok: true,
      status: done ? finalOutcome(progress).state : 'continue',
      weekStart,
      next_step: done ? null : allSteps[progress.step_index]?.key,
      progress
    });
  } catch (err) {
    try {
      await saveState(sb, {
        state: 'failed',
        finished_at: new Date().toISOString(),
        last_error: err?.message || String(err)
      });
    } catch { /* ignore */ }
    return sendJson(res, 500, { ok: false, error: err?.message || String(err) });
  }
}
