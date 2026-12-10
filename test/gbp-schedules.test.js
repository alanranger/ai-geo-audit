import test from 'node:test';
import assert from 'node:assert/strict';
import { gbpScheduleOf, isLocalVikingBulk, isLocalVikingSchedule } from '../lib/marketing/gbp-schedules.mjs';

const step = {
  step_key: 'gpt-localviking-lvj8d2ym',
  scheduled_day: '2026-12-04',
  step: 'SCHEDULED GBP: 2027 Photo Editing Software: Which One is Right for You',
  brief: 'Native LocalViking status: SCHEDULED, verified 2026-12-03T00:29:39.236Z. Publication planned Friday 04 December 2026 00:04 Europe/London. NOT yet verified published. Provider ID: lvj8d2ym. Provider schedule: https://localviking.com/locations/8lg1rwml/local_posts/lvj8d2ym/edit. Destination (matched upload): https://www.alanranger.com/blog-on-photography/photo-editing-software.',
  featured: [{ title: '2027 Photo Editing Software: Which One is Right for You', url: 'https://www.alanranger.com/blog-on-photography/photo-editing-software' }]
};

test('a LocalViking row is a schedule: matched title, London time, provider link, never a guessed type', () => {
  assert.equal(isLocalVikingSchedule(step), true);
  assert.equal(isLocalVikingSchedule({ key: 'step|gbp|check' }), false);
  const g = gbpScheduleOf(step);
  assert.equal(g.title, '2027 Photo Editing Software: Which One is Right for You');
  assert.equal(g.day, '2026-12-04');
  assert.equal(g.at, '2026-12-04T00:04:00.000Z');
  assert.equal(g.url, 'https://localviking.com/locations/8lg1rwml/local_posts/lvj8d2ym/edit');
  assert.equal(g.type, null);
  assert.equal(g.matched, true);
});

test('bulk LocalViking is the calendar scrape; GPT Google Business steps are not bulk', () => {
  assert.equal(isLocalVikingBulk(step), true);
  assert.equal(isLocalVikingBulk({ channel: 'Google Business - LocalViking', key: 'other' }), true);
  assert.equal(isLocalVikingBulk({ key: 'step|gbp|2027-01-02|/hay-woods', channel: 'Google Business' }), false);
  assert.equal(isLocalVikingBulk({ key: 'step|2026-12-07|Google Business|2026-12-07', channel: 'Google Business' }), false);
  assert.equal(isLocalVikingSchedule(step), true);
});

test('an unmatched schedule keeps the native summary', () => {
  const g = gbpScheduleOf({ ...step, brief: step.brief.replace('Destination (matched upload)', 'Native summary'), featured: [] });
  assert.equal(g.matched, false);
  assert.equal(g.title, '2027 Photo Editing Software: Which One is Right for You');
});
