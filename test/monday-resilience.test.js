import test from 'node:test';
import assert from 'node:assert/strict';
import {
  forceFailSafeForEmail,
  missingRunAlarmDue,
  shouldRetryStep,
  shouldSkipDependants,
  staleBannerText
} from '../lib/ceo-weekly/monday-resilience.js';

test('failed steps do not skip dependants', () => {
  assert.equal(shouldSkipDependants(), false);
});

test('never force fail-safe for a single failed step', () => {
  assert.equal(forceFailSafeForEmail(), false);
});

test('retry once then stop', () => {
  const progress = { retries: { audit_scan: 0 } };
  const fail = { ok: false, error: 'timeout' };
  assert.equal(shouldRetryStep(progress, 'audit_scan', fail), true);
  progress.retries.audit_scan = 1;
  assert.equal(shouldRetryStep(progress, 'audit_scan', fail), false);
});

test('missing run alarm — Monday 07:00 UK only', () => {
  const mon7 = new Date('2026-12-14T07:15:00Z');
  assert.equal(missingRunAlarmDue(mon7, false), true);
  assert.equal(missingRunAlarmDue(mon7, true), false);
  assert.equal(missingRunAlarmDue(new Date('2026-12-13T12:00:00Z'), false), false);
});

test('stale banner mentions steps', () => {
  assert.match(staleBannerText(['audit_scan'], '2026-12-14'), /audit_scan/);
});

test('brief HTML still sends with a STALE banner when a step failed', async () => {
  const { renderCeoWeeklyHtml } = await import('../lib/ceo-weekly/email.js');
  const html = renderCeoWeeklyHtml({
    generated_at: '2026-12-14T08:00:00Z',
    strategy: { error: 'x' },
    section_g: { error: 'x' },
    stale_refresh_banner: 'STALE — audit_scan failed this week; last good data 2026-12-07'
  });
  assert.match(html, /STALE — audit_scan/);
});