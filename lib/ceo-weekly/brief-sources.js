/**
 * Live source flags for the slim Monday brief (Q1905).
 * Step completeness lives in step-completeness.js; this file names foot-line failures
 * from Monday steps plus Ads / social / YouTube / email freshness.
 */
import { addDaysYmd } from './shared.js';
import { applyStepCompleteness, formatFootLine, STEP_PLAIN } from './step-completeness.js';

export { formatFootLine, STEP_PLAIN };

export function eachYmd(from, to) {
  const out = [];
  let d = from;
  while (d && to && d <= to) {
    out.push(d);
    d = addDaysYmd(d, 1);
  }
  return out;
}

export function formatDayRange(days) {
  const list = [...new Set(days || [])].sort();
  if (!list.length) return '';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const label = (ymd) => `${Number(ymd.slice(8, 10))} ${months[Number(ymd.slice(5, 7)) - 1]}`;
  if (list.length === 1) return label(list[0]);
  const first = list[0];
  const last = list[list.length - 1];
  const span = eachYmd(first, last);
  if (span.length === list.length && first.slice(0, 7) === last.slice(0, 7)) {
    return `${Number(first.slice(8, 10))}–${Number(last.slice(8, 10))} ${months[Number(first.slice(5, 7)) - 1]}`;
  }
  return list.map(label).join(', ');
}

export function missingYmd(have, from, to) {
  const set = have instanceof Set ? have : new Set(have || []);
  return eachYmd(from, to).filter((d) => !set.has(d));
}

function fail(key, reason) {
  return { key, name: STEP_PLAIN[key] || key, reason };
}

export function hoursSince(iso, nowMs) {
  if (!iso) return Infinity;
  const h = (nowMs - Date.parse(iso)) / 3600000;
  return Number.isFinite(h) ? h : Infinity;
}

export function assessAdsSync(report, week, nowMs, syncedAt) {
  const syncIso = syncedAt || report?.synced_at || report?.updated_at;
  const age = hoursSince(syncIso, nowMs);
  if (!syncIso || age > 26) {
    const days = Number.isFinite(age) && age < 1e6 ? Math.max(1, Math.round(age / 24)) : null;
    return fail('chatgpt_ads', days ? `last sync ${days} day${days === 1 ? '' : 's'} ago` : 'no sync');
  }
  const have = new Set((report?.days || []).map((r) => String(r.date || '').slice(0, 10)));
  const miss = missingYmd(have, week.from, week.to);
  if (miss.length) return fail('chatgpt_ads', `no ${formatDayRange(miss)}`);
  return null;
}

export function assessSocialFresh(daily, asOfYmd, nowMs) {
  const cutoff = Date.parse(`${asOfYmd}T12:00:00Z`) - 48 * 3600000;
  const latest = { instagram: 0, facebook: 0 };
  for (const row of daily || []) {
    const ch = String(row.channel || '').toLowerCase();
    if (ch !== 'instagram' && ch !== 'facebook') continue;
    const t = Date.parse(`${String(row.date || '').slice(0, 10)}T12:00:00Z`);
    if (Number.isFinite(t) && t > latest[ch]) latest[ch] = t;
  }
  const miss = [];
  if (!latest.instagram || latest.instagram < cutoff) miss.push('Instagram');
  if (!latest.facebook || latest.facebook < cutoff) miss.push('Facebook');
  if (!miss.length) return null;
  return fail('social_ig_fb', `${miss.join(' and ')} not collected in 48 hours`);
}

export function assessYoutubeEnds(yt, week) {
  const have = new Set((yt || []).map((r) => String(r.captured_date || '').slice(0, 10)));
  if (have.has(week.from) && have.has(week.to)) return null;
  return fail('youtube_stats', 'missing week-end snapshots');
}

export function assessSqsWeek(emails, week) {
  const have = new Set(
    (emails || []).map((e) => String(e.sent_on || '').slice(0, 10)).filter((d) => d >= week.from && d <= week.to)
  );
  if ((emails || []).some((e) => e.expected && !have.has(String(e.sent_on || '').slice(0, 10)))) {
    return fail('sqs_email', 'a send in the week has no collected stats');
  }
  return null;
}

export function assessGa4Week(dates, week) {
  const miss = missingYmd(dates, week.from, week.to);
  if (!miss.length) return null;
  return fail('ga4_sync', `no data for ${formatDayRange(miss)}`);
}

function fromMondaySteps(steps, nowMs) {
  const out = [];
  for (const s of steps || []) {
    if (s.body && Object.keys(s.body).length) {
      const assessed = applyStepCompleteness(s.key, {
        done: true, ok: s.ok, body: s.body, error: s.error, nowMs
      });
      if (assessed.ok === false) {
        const reason = String(assessed.error || assessed.completeness?.reason || 'incomplete')
          .replace(/^[A-Za-z0-9_ &]+:\s*/, '');
        out.push(fail(s.key, reason));
        continue;
      }
    }
    if (s.ok === false) {
      const reason = String(s.error || 'failed this week').replace(/^[A-Za-z0-9_ &]+:\s*/, '');
      out.push(fail(s.key, reason));
    }
  }
  return out;
}

export function collectBriefFailures(metrics, nowMs = Date.now()) {
  const mkt = metrics.marketing_week || metrics.slim_mkt || {};
  const week = mkt.week || {};
  const seen = new Map();
  const add = (f) => {
    if (f && !seen.has(f.key)) seen.set(f.key, f);
  };
  fromMondaySteps(metrics.monday_steps || [], nowMs).forEach(add);
  for (const key of metrics.stale_refresh_steps || []) {
    add(fail(key, 'failed this week'));
  }
  if (mkt.sourceChecks && week.from && week.to) {
    add(assessGa4Week(mkt.ga4Dates || [], week));
    add(assessAdsSync(mkt.adsReport || mkt.ads?.report, week, nowMs, mkt.adsSyncedAt));
    add(assessSocialFresh(mkt.daily, metrics.slim?.asOfYmd || week.to, nowMs));
    add(assessYoutubeEnds(mkt.yt, week));
    add(assessSqsWeek(mkt.emails, week));
  }
  const academyAt = metrics.academy?.as_of || metrics.academy_front?.as_of;
  const asOf = metrics.slim?.asOfYmd;
  if (asOf && academyAt && String(academyAt).slice(0, 10) !== asOf) {
    add(fail('academy_refresh', 'snapshot not from today'));
  }
  return [...seen.values()];
}

export function briefSourceFlags(failures) {
  const keys = new Set((failures || []).map((f) => f.key));
  const seo = ['trad_seo_render', 'content_extractability_sync', 'audit_scan', 'dfs_full_index', 'dfs_summary', 'domain_strength', 'llm_visibility', 'gsc_url_inspection', 'ranking_ai', 'schema_qa'].some((k) => keys.has(k));
  const mkt = ['ga4_sync', 'acquisition_channels', 'chatgpt_ads', 'social_ig_fb', 'youtube_stats', 'sqs_email'].some((k) => keys.has(k));
  const academy = keys.has('academy_refresh');
  return { seo, mkt, academy, ads: keys.has('chatgpt_ads'), social: keys.has('social_ig_fb') };
}

export function attachBriefSources(metrics, nowMs = Date.now()) {
  const failures = collectBriefFailures(metrics, nowMs);
  const sheet = metrics.section_g?.booking_sheet_uploaded;
  metrics.brief_sources = {
    failures,
    flags: briefSourceFlags(failures),
    foot: formatFootLine(failures, sheet)
  };
  return metrics;
}
