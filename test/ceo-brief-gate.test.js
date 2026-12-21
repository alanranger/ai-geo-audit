/**
 * Pre-send sense-check (batch 8 task 8). Replays the real 2 Nov figures: the broken morning run (scores 16/23,
 * top-10 15, 1,174 of 2,023 owner slots on google.com, 55 stale reds) must hold; the corrected run (33/41,
 * top-10 39, 5 of 1,871 on google.com, no stale findings) must pass. Previous week = 26 Oct (29/35, top-10 41).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { assessBriefGate } from '../lib/ceo-weekly/brief-gate.js';
import { BRIEF_GATE } from '../lib/ceo-weekly/brief-gate-config.js';
import { finalOutcome } from '../api/cron/ceo-weekly-full-refresh.js';
import { isHaltRequested } from '../lib/ceo-weekly/monday-ranking-guards.js';

const rowsWithOwners = (google, total) => {
  const owners = Array.from({ length: total }, (_, i) => ({ domain: i < google ? 'google.com' : `site${i}.co.uk`, position: 1, ours: false }));
  return [{ serp_surface_stack: [{ type: 'organic', owners }] }];
};
const STEPS = BRIEF_GATE.requiredSteps.map((key) => ({ key, ok: true }));
const RUN_START = '2026-11-02T09:30:03Z';
const stale = Array.from({ length: 55 }, (_, i) => ({ check_id: i < 35 ? 'A2' : 'A3', severity: 'red', last_checked: '2026-10-30T21:32:44Z' }));
const previous = { surface_visibility_score: 29, top_of_page_score: 35, top10: 41, ranking_quality: 'complete' };

const broken = {
  current: { surface_visibility_score: 16, top_of_page_score: 23, top10: 15, ranking_quality: 'complete' },
  previous, rankingRows: rowsWithOwners(1174, 2023), shownFindings: stale, latestFullRunStart: RUN_START, steps: STEPS,
};
const corrected = {
  current: { surface_visibility_score: 33, top_of_page_score: 41, top10: 39, ranking_quality: 'complete' },
  previous, rankingRows: rowsWithOwners(5, 1871),
  shownFindings: [{ check_id: 'D5', severity: 'amber', last_checked: '2026-11-02T11:43:50Z' }], latestFullRunStart: RUN_START, steps: STEPS,
};

test('broken 2 Nov ranking swings no longer hold the brief (Q1400 sales/bookings only)', () => {
  const g = assessBriefGate(broken);
  assert.equal(g.held, false, JSON.stringify(g.failures));
  assert.equal(g.checks.some((c) => c.id.startsWith('dial_move_')), false);
});

test('corrected 2 Nov data passes', () => {
  const g = assessBriefGate(corrected);
  assert.equal(g.held, false, JSON.stringify(g.failures));
});

test('sales/bookings holds: stale sheet, failed revenue_sync; ranking/ga4 do not hold', () => {
  assert.deepEqual(assessBriefGate({ ...corrected, current: { ...corrected.current, ranking_quality: 'incomplete' } }).failures, []);
  const noGa4 = STEPS.map((s) => (s.key === 'ga4_sync' ? { ...s, ok: false } : s));
  assert.equal(assessBriefGate({ ...corrected, steps: noGa4 }).held, false);
  const noRev = [{ key: 'revenue_sync', ok: false }];
  const g = assessBriefGate({ ...corrected, steps: noRev });
  assert.ok(g.failures.some((f) => f.id === 'revenue_sync' || f.id === 'sources_refreshed'));
  const stale = assessBriefGate({ ...corrected, asOfYmd: '2026-12-21', sheetUploaded: '2026-12-01T10:00:00Z' });
  assert.ok(stale.failures.some((f) => f.id === 'booking_sheet_age'));
});

test('a held brief is a terminal state for the Monday refresh (no re-send loop)', () => {
  assert.equal(finalOutcome({ failed_keys: [], email_held: true }).state, 'held');
  assert.equal(finalOutcome({ failed_keys: [], email_sent: true }).state, 'done');
  assert.equal(isHaltRequested({ state: 'held' }, { email_held: true }), true);
  assert.equal(isHaltRequested({ state: 'running' }, { email_held: false }), false);
});
