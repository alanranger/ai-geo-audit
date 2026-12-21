import test from 'node:test';
import assert from 'node:assert/strict';
import { applyStepCompleteness, formatFootLine, STEP_PLAIN } from '../lib/ceo-weekly/step-completeness.js';
import {
  assessAdsSync, assessSocialFresh, assessYoutubeEnds, assessGa4Week, formatDayRange
} from '../lib/ceo-weekly/brief-sources.js';
import { renderCeoWeeklyHtml } from '../lib/ceo-weekly/email.js';

const now = Date.parse('2026-12-21T12:00:00Z');

function stale(key, body, extra = {}) {
  return applyStepCompleteness(key, { done: true, ok: true, body, nowMs: now, ...extra });
}

function footFor(key, body, extra) {
  const out = stale(key, body, extra);
  assert.equal(out.ok, false, `${key} should be ok:false`);
  const failures = [{ key, name: STEP_PLAIN[key], reason: String(out.error).replace(/^[A-Za-z0-9_ &]+:\s*/, '') }];
  const foot = formatFootLine(failures);
  assert.match(foot.text, /⚠ Not complete/);
  assert.match(foot.text, new RegExp(STEP_PLAIN[key].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  return { out, foot };
}

test('ga4_sync truncated week is ok:false and named on the foot', () => {
  const { foot } = footFor('ga4_sync', { missing_days: ['19–20 Dec'], metrics: { captured_at: '2026-12-21T09:00:00Z' } });
  assert.match(foot.text, /no data for 19–20 Dec/);
});

test('acquisition_channels missing a sync is ok:false', () => {
  footFor('acquisition_channels', { results: [{ ok: true }, { ok: true }, { ok: false }, { ok: true }] });
});

test('academy_refresh stale snapshot is ok:false', () => {
  footFor('academy_refresh', { ok: true, academy: { as_of: '2026-12-18T09:00:00Z' }, expect_as_of: '2026-12-21' });
});

test('trad_seo_render short page count is ok:false', () => {
  footFor('trad_seo_render', { pages: 10, total: 460 });
});

test('content_extractability_sync short rows is ok:false', () => {
  footFor('content_extractability_sync', { rows: 10, expected: 460 });
});

test('content_extractability_sync eval cache older than audit is ok:false', () => {
  const { foot } = footFor('content_extractability_sync', {
    evalLastAt: '2026-12-11T14:42:00Z',
    schemaAuditLastAt: '2026-12-21T16:15:00Z'
  });
  assert.match(foot.text, /evaluation cache older than schema audit/);
});

test('revenue_sync failed stripe is ok:false', () => {
  footFor('revenue_sync', { squarespace: { ok: true }, stripe: { ok: false } });
});

test('sync_csv stale heartbeat is ok:false', () => {
  footFor('sync_csv', { run_at: '2026-12-18T09:00:00Z' });
});

test('audit_scan short pages is ok:false', () => {
  footFor('audit_scan', { pages: 10, expected: 460 });
});

test('dfs_full_index short rows is ok:false', () => {
  footFor('dfs_full_index', { saved: 10, expected: 100 });
});

test('dfs_summary stale stamp is ok:false', () => {
  footFor('dfs_summary', { ok: true, updated_at: '2026-12-18T09:00:00Z' });
});

test('domain_strength remaining batches is ok:false', () => {
  footFor('domain_strength', { capped: true, remaining: 12 });
});

test('llm_visibility missing engines is ok:false', () => {
  footFor('llm_visibility', { engines: { chat_gpt: {} }, prompts_done: 5, prompts_total: 20 });
});

test('gsc_url_inspection short index is ok:false', () => {
  footFor('gsc_url_inspection', { urlIndex: 10, total: 80 });
});

test('ranking_ai 50 of 94 is ok:false', () => {
  footFor('ranking_ai', { keywords: 50, expected_keywords: 94 });
});

test('silent_faults short pages is ok:false', () => {
  footFor('silent_faults', { pagesChecked: 10, expected: 460 });
});

test('ChatGPT Ads stale sync and missing week days fail', () => {
  const week = { from: '2026-12-14', to: '2026-12-20' };
  const staleAds = assessAdsSync({ days: [] }, week, now, '2026-12-18T09:00:00Z');
  assert.equal(staleAds.key, 'chatgpt_ads');
  const miss = assessAdsSync({
    days: [{ date: '2026-12-14' }]
  }, week, now, '2026-12-21T09:00:00Z');
  assert.match(miss.reason, /no /);
});

test('social IG/FB older than 48 hours fails', () => {
  const f = assessSocialFresh([{ channel: 'instagram', date: '2026-12-18' }], '2026-12-21', now);
  assert.equal(f.key, 'social_ig_fb');
});

test('YouTube missing week-end rows fails', () => {
  const f = assessYoutubeEnds([{ captured_date: '2026-12-14' }], { from: '2026-12-14', to: '2026-12-20' });
  assert.equal(f.key, 'youtube_stats');
});

test('GA4 missing week days uses a named range', () => {
  assert.equal(formatDayRange(['2026-12-19', '2026-12-20']), '19–20 Dec');
  const f = assessGa4Week(['2026-12-14'], { from: '2026-12-14', to: '2026-12-20' });
  assert.match(f.reason, /no data for/);
});

test('slim email foot lists a failed source and greys the section', () => {
  const html = renderCeoWeeklyHtml({
    generated_at: '2026-12-28T09:00:00Z',
    sales_tab: { available: true, month: 12, categories: [] },
    slim: { asOfYmd: '2026-12-28' },
    monday_steps: [{ key: 'ga4_sync', done: true, ok: true, body: { missing_days: ['19–20 Dec'], metrics: { captured_at: '2026-12-28T09:00:00Z' } } }]
  });
  assert.match(html, /⚠ Not complete/);
  assert.match(html, /Google Analytics/);
  assert.doesNotMatch(html, /✓ All data fresh/);
});
