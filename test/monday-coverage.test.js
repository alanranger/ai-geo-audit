import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isMonthlyFullSweep,
  shouldCarryForwardRender,
  selectGscInspectUrls,
  shouldEnqueueChain,
  stepAlreadyOk,
  tickLockBusy
} from '../lib/ceo-weekly/monday-coverage.js';
import { enqueueMondayChain, mondayChainUrl } from '../lib/ceo-weekly/monday-chain.js';

test('first week of the month is the full sweep', () => {
  assert.equal(isMonthlyFullSweep('2026-12-07'), true);
  assert.equal(isMonthlyFullSweep('2026-12-14'), false);
  assert.equal(isMonthlyFullSweep('2027-01-04'), true);
});

test('carry-forward skips fresh blogs, never money/landing or failed pages', () => {
  const nowMs = Date.parse('2026-12-14T12:00:00Z');
  const fresh = { outcome: 'checked', checked_at: '2026-12-12T12:00:00Z' };
  const old = { outcome: 'checked', checked_at: '2026-11-01T12:00:00Z' };
  const fail = { outcome: 'not_checked', checked_at: '2026-12-12T12:00:00Z' };
  assert.equal(shouldCarryForwardRender({ t: 'blog' }, fresh, { nowMs, weeklyCarry: true }), true);
  assert.equal(shouldCarryForwardRender({ t: 'other' }, fresh, { nowMs, weeklyCarry: true }), true);
  assert.equal(shouldCarryForwardRender({ t: 'money' }, fresh, { nowMs, weeklyCarry: true }), false);
  assert.equal(shouldCarryForwardRender({ t: 'landing' }, fresh, { nowMs, weeklyCarry: true }), false);
  assert.equal(shouldCarryForwardRender({ t: 'blog' }, old, { nowMs, weeklyCarry: true }), false);
  assert.equal(shouldCarryForwardRender({ t: 'blog' }, fail, { nowMs, weeklyCarry: true }), false);
  assert.equal(shouldCarryForwardRender({ t: 'blog' }, fresh, { nowMs }), false);
});

test('GSC weekly inspects money, failures, stale, and missing; monthly takes all', () => {
  const nowMs = Date.parse('2026-12-14T12:00:00Z');
  const urls = ['https://a/money', 'https://a/blog-fresh', 'https://a/blog-stale', 'https://a/blog-fail'];
  const cache = new Map([
    ['https://a/blog-fresh', { audit_status: 'pass', inspected_at: '2026-12-14T10:00:00Z' }],
    ['https://a/blog-stale', { audit_status: 'pass', inspected_at: '2026-10-01T10:00:00Z' }],
    ['https://a/blog-fail', { audit_status: 'fail', inspected_at: '2026-12-14T10:00:00Z' }]
  ]);
  const pageTypeOf = (u) => (u.includes('money') ? 'money' : 'blog');
  const weekly = selectGscInspectUrls(urls, cache, { nowMs, pageTypeOf });
  assert.deepEqual(weekly, ['https://a/money', 'https://a/blog-stale', 'https://a/blog-fail']);
  assert.equal(selectGscInspectUrls(urls, cache, { fullSweep: true, nowMs, pageTypeOf }).length, 4);
});

test('never self-fetch the Monday cron (Vercel 508)', async () => {
  assert.equal(shouldEnqueueChain({ ok: true, done: false }), false);
  assert.equal(mondayChainUrl('https://x/'), 'https://x/api/cron/ceo-weekly-full-refresh');
  let fetches = 0;
  const prev = globalThis.fetch;
  globalThis.fetch = async () => {
    fetches += 1;
    return { ok: true };
  };
  try {
    await enqueueMondayChain({ base: 'https://x', headers: {} });
  } finally {
    globalThis.fetch = prev;
  }
  assert.equal(fetches, 0);
});

test('already-ok steps are skipped on resume', () => {
  const progress = { steps: [{ key: 'audit_scan', ok: true }, { key: 'schema_qa', ok: false }] };
  assert.equal(stepAlreadyOk(progress, 'audit_scan'), true);
  assert.equal(stepAlreadyOk(progress, 'schema_qa'), false);
  assert.equal(stepAlreadyOk(progress, 'ranking_ai'), false);
});

test('tick lock blocks overlap then expires', () => {
  const now = Date.parse('2026-12-14T12:00:00Z');
  assert.equal(tickLockBusy({ tick_lock: '2026-12-14T11:58:00Z' }, now), true);
  assert.equal(tickLockBusy({ tick_lock: '2026-12-14T11:50:00Z' }, now), false);
  assert.equal(tickLockBusy({}, now), false);
});
