/**
 * Full-year forecast: early-month pace floor (trailing-3 until day 10).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { positionFigures } from '../lib/revenue-position.mjs';

const TARGETS = {
  day_fraction: 0.1,
  rev: {
    month: { survival: 5000, stretch1: 1, stretch2: 1 },
    ytd: { survival: 1, stretch1: 1, stretch2: 1 },
    year: { survival: 61800, stretch1: 1, stretch2: 1 }
  },
  gp: {
    month: { survival: 3700, stretch1: 1, stretch2: 1 },
    ytd: { survival: 1, stretch1: 1, stretch2: 1 },
    year: { survival: 44400, stretch1: 1, stretch2: 1 }
  },
  bills_line: { rev: 4801, gp: 3700 }
};

function monthRev(year, month, revenue, gpAmount = Math.round(revenue * 0.75)) {
  return { year, month, category_order: 1, revenue, gpAmount };
}

function trailingThree(year) {
  return [
    monthRev(year, 10, 4977, 3733),
    monthRev(year, 11, 4977, 3733),
    monthRev(year, 12, 4977, 3733)
  ];
}

function baseRt({ year, month, daysElapsed, bookedRev, bookedGp, extraBreakdown = [] }) {
  const dim = new Date(year, month, 0).getDate();
  const breakdown = [
    ...trailingThree(year - 1),
    monthRev(year, month, bookedRev, bookedGp),
    ...extraBreakdown
  ];
  return {
    config: { now: { year, month } },
    currentMonthPulse: {
      days_elapsed: daysElapsed,
      days_in_month: dim,
      days_remaining: dim - daysElapsed
    },
    categoryBreakdown: breakdown,
    businessTargets: { position: TARGETS }
  };
}

function figuresBoth(rt) {
  return { rev: positionFigures(rt, 'rev'), gp: positionFigures(rt, 'gp') };
}

test('1 Jan: thin pace uses trailing-3 for full-year forecast only', () => {
  const rt = baseRt({ year: 2027, month: 1, daysElapsed: 1, bookedRev: 1, bookedGp: 1 });
  const { rev, gp } = figuresBoth(rt);
  const t3 = 4977;
  assert.equal(rev.t3, t3);
  assert.equal(rev.pace, 31);
  assert.equal(rev.monthForecast, t3);
  assert.equal(rev.forecast, 0 + t3 + 11 * t3);
  assert.equal(rev.forecast, 59724);
  assert.equal(rev.ytd, 1);
  assert.equal(rev.booked, 1);
  assert.equal(gp.t3, 3733);
  assert.equal(gp.forecast, 3733 * 12);
  assert.equal(gp.ytd, 1);
  assert.equal(gp.pace, 31);
});

test('15 Jan: strong pace replaces trailing-3 in full-year forecast', () => {
  const rt = baseRt({ year: 2027, month: 1, daysElapsed: 15, bookedRev: 3000, bookedGp: 2250 });
  const rev = positionFigures(rt, 'rev');
  const pace = (3000 / 15) * 31;
  assert.ok(Math.abs(rev.pace - pace) < 0.01);
  assert.equal(rev.monthForecast, rev.pace);
  assert.equal(rev.ytd, 3000);
  assert.equal(rev.booked, 3000);
  assert.notEqual(rev.monthForecast, rev.t3);
  assert.equal(rev.forecast, rev.monthForecast + 11 * rev.t3);
});

test('day 5: pace above trailing-3 wins before day 10', () => {
  const rt = baseRt({ year: 2027, month: 1, daysElapsed: 5, bookedRev: 4000, bookedGp: 3000 });
  const rev = positionFigures(rt, 'rev');
  const pace = (4000 / 5) * 31;
  assert.equal(rev.monthForecast, pace);
  assert.ok(rev.monthForecast > rev.t3);
  assert.equal(rev.ytd, 4000);
  assert.equal(rev.booked, 4000);
});

test('rev and gp bases with JLR-off style breakdown (JLR month omitted from totals)', () => {
  const jlrOct = { year: 2026, month: 10, category_order: 2, revenue: 500, gpAmount: 100 };
  const withJlr = baseRt({
    year: 2027, month: 1, daysElapsed: 1, bookedRev: 1, bookedGp: 1,
    extraBreakdown: [jlrOct]
  });
  const withoutJlr = baseRt({ year: 2027, month: 1, daysElapsed: 1, bookedRev: 1, bookedGp: 1 });
  const on = figuresBoth(withJlr);
  const off = figuresBoth(withoutJlr);
  assert.ok(on.rev.t3 > off.rev.t3);
  assert.equal(off.rev.forecast, 59724);
  assert.ok(on.rev.forecast > off.rev.forecast);
  assert.equal(off.gp.ytd, off.gp.booked);
  assert.equal(on.gp.ytd, on.gp.booked);
});