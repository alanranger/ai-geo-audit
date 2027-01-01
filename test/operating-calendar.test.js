import { test } from 'node:test';
import assert from 'node:assert/strict';
import { operatingCalendar, fyQuarters, yearForMonth, findingsWindowStem } from '../lib/operating-calendar.mjs';

test('1 Jan 2027: calendar 2027, previous full year 2026, FY still 2026-10-01', () => {
  const c = operatingCalendar(new Date('2027-01-01T12:00:00Z'));
  assert.equal(c.currentYear, 2027);
  assert.equal(c.previousYear, 2026);
  assert.equal(c.priorYear, 2025);
  assert.equal(c.fyStart, '2026-10-01');
  assert.equal(c.fyEnd, '2027-09-30');
  assert.equal(c.fyLabel, '2026–27');
  assert.equal(c.findingsOlder, '2025->2026');
  assert.equal(c.findingsNewer, '2026->2027');
  assert.equal(c.ytdStart, '2027-01-01');
});

test('1 Oct 2027 rolls FY start to 2027-10-01', () => {
  const c = operatingCalendar(new Date('2027-10-01T12:00:00Z'));
  assert.equal(c.fyStart, '2027-10-01');
  assert.equal(c.findingsNewer, '2026->2027');
  assert.equal(fyQuarters(new Date('2027-10-01T12:00:00Z'))[0].start_date, '2027-10-01');
});

test('yearForMonth follows Oct–Sep FY', () => {
  const jan = new Date('2027-01-15T12:00:00Z');
  assert.equal(yearForMonth(10, jan), 2026);
  assert.equal(yearForMonth(1, jan), 2027);
  const oct = new Date('2027-10-15T12:00:00Z');
  assert.equal(yearForMonth(10, oct), 2027);
  assert.equal(yearForMonth(1, oct), 2028);
});

test('findingsWindowStem', () => {
  assert.equal(findingsWindowStem('2026->2027'), '2026_to_2027');
});
