/**
 * Q1225: Survival Cockpit maps Booking Sheet 4+5+8+9 to Gift Vouchers & Pick n Mix (net);
 * leftover categories are Unmapped, never dropped.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { MONEY_PAGE_TIERS, synthesiseLegacyTierRevenueFromRow } from '../api/aigeo/revenue-funnel-summary.js';
import fs from 'node:fs';
import vm from 'node:vm';
import { FUNNEL_TIERS, unmappedBookingCats, renderMoneyByTierHtml, isPassThroughGpTier } from '../lib/money-pages-by-tier.mjs';
import { monthlyTotals, SHEET_CATEGORY_ORDERS, renderPositionHtml } from '../lib/revenue-position.mjs';
import { sheetYtdTarget } from '../lib/funnel-targets.mjs';

test('MONEY_PAGE_TIERS maps 1–12; leftover category revenue is unmapped', () => {
  const mapped = MONEY_PAGE_TIERS.flatMap((t) => t.categories || []).sort((a, b) => a - b);
  assert.deepEqual(mapped, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  const gift = MONEY_PAGE_TIERS.find((t) => t.id === 'gift_pnm');
  assert.equal(gift.label, 'Gift Vouchers & Pick n Mix (net)');
  assert.deepEqual(gift.categories, [4, 5, 8, 9]);
  assert.equal(MONEY_PAGE_TIERS.find((t) => t.id === 'unmapped').label, 'Unmapped');

  const out = synthesiseLegacyTierRevenueFromRow({
    category_revenue: {
      1: 150, 2: 300, 3: 100.12, 4: 0, 5: 0, 6: 0, 7: 0, 8: 75, 9: 0, 10: 0, 11: 0, 12: 79, 99: 12.5
    }
  });
  assert.equal(out.courses, 150);
  assert.equal(out.workshops_nonres, 300);
  assert.equal(out.workshops_residential, 100.12);
  assert.equal(out.services, 0);
  assert.equal(out.hire, 0);
  assert.equal(out.academy, 79);
  assert.equal(out.gift_pnm, 75);
  assert.equal(out.unmapped, 12.5);
});

test('YTD net of 4+5+8+9 is −239; Dec MTD is 75', () => {
  const ytd = synthesiseLegacyTierRevenueFromRow({
    category_revenue: { 4: 286, 5: -1020, 8: 1240, 9: -745, 1: 4240 }
  });
  assert.equal(ytd.gift_pnm, -239);
  assert.equal(ytd.courses, 4240);
  assert.equal(ytd.unmapped, 0);
});

test('FUNNEL_TIERS is exhaustive; leftover category is Unmapped in the money-pages table', () => {
  const mapped = FUNNEL_TIERS.flatMap((t) => t.cats).sort((a, b) => a - b);
  assert.deepEqual(mapped, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  assert.deepEqual(unmappedBookingCats([{ category_order: 13, revenue: 40 }]), [13]);
  assert.deepEqual(unmappedBookingCats([{ category_order: 8, revenue: 75 }]), []);
  const html = renderMoneyByTierHtml({
    diagnosis: { tier_rollup: [], unmapped_product_categories: [] },
    moneyPerf: [],
    categoryBreakdown: [{ category_order: 13, year: 2026, month: 11, revenue: 40, gpAmount: 0 }],
    now: { year: 2026, month: 12 },
    windowMonths: 12
  });
  assert.match(html, /Unmapped/);
  assert.match(html, /Gift Vouchers &amp; Pick n Mix \(net\)/);
});

test('Where we are now and the month chart include all 12 Booking Sheet categories', () => {
  assert.deepEqual(SHEET_CATEGORY_ORDERS, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  const dec = monthlyTotals([
    { year: 2026, month: 12, category_order: 1, revenue: 150, gpAmount: 135 },
    { year: 2026, month: 12, category_order: 2, revenue: 697, gpAmount: 523 },
    { year: 2026, month: 12, category_order: 3, revenue: 100, gpAmount: 35 },
    { year: 2026, month: 12, category_order: 8, revenue: 75, gpAmount: 45 },
    { year: 2026, month: 12, category_order: 12, revenue: 79, gpAmount: 78 }
  ]).get('2026-12');
  assert.equal(dec.rev, 1101);
  const sandbox = { window: {} };
  vm.runInNewContext(fs.readFileSync(new URL('../lib/monthly-chart.js', import.meta.url), 'utf8'), sandbox);
  assert.equal(sandbox.window.MonthlyChart.categoryIds.join(','), '1,2,3,4,5,6,7,8,9,10,11,12');
});

test('Gift / PnM is a GP pass-through: no GP of its own', () => {
  assert.equal(isPassThroughGpTier('gift_pnm'), true);
  assert.equal(isPassThroughGpTier('courses'), false);
  assert.equal(isPassThroughGpTier('hire'), false);
});

test('Cockpit YTD target is the Booking Sheet YTD Targ (full current month, not day-prorata)', () => {
  const w = [0.07521252934116325, 0.06067643446464093, 0.04000145481810577, 0.08232636606021268,
    0.09632395441942966, 0.10365892349055628, 0.07802860955759541, 0.059322782171763656,
    0.09301816004677799, 0.12141397128972423, 0.09990817859570883, 0.0901086357443213];
  const cats = { 1: 666.6666666666666, 2: 1666.6666666666667, 3: 833.3333333333334, 4: 100, 5: -100,
    6: 80, 7: 800, 8: 83, 9: -100, 10: 100, 11: 500, 12: 250 };
  const dec = 11;
  assert.equal(sheetYtdTarget(cats, [1], w, dec), 8000);
  assert.equal(sheetYtdTarget(cats, [2], w, dec), 20000);
  assert.equal(sheetYtdTarget(cats, [3], w, dec), 10000);
  assert.equal(sheetYtdTarget(cats, [6, 7], w, dec), 10560);
  assert.equal(sheetYtdTarget(cats, [10, 11], w, dec), 7200);
  assert.equal(sheetYtdTarget(cats, [12], w, dec), 3000);
  assert.equal(sheetYtdTarget(cats, [4, 5, 8, 9], w, dec), -204);
  assert.equal(sheetYtdTarget(cats, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], w, dec), 58556);
  assert.equal(sheetYtdTarget(cats, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], w, 10), 53280);
});

test('Where we are now defaults to Revenue, not GP', () => {
  const html = renderPositionHtml({
    asOf: '2026-12-13',
    config: { now: { year: 2026, month: 12 } },
    currentMonthPulse: { days_elapsed: 13, days_in_month: 31, days_remaining: 18 },
    categoryBreakdown: [
      { year: 2026, month: 12, category_order: 1, revenue: 150, gpAmount: 135 },
      { year: 2026, month: 12, category_order: 2, revenue: 697, gpAmount: 523 },
      { year: 2026, month: 12, category_order: 3, revenue: 100, gpAmount: 35 },
      { year: 2026, month: 12, category_order: 8, revenue: 75, gpAmount: 45 },
      { year: 2026, month: 12, category_order: 12, revenue: 79, gpAmount: 78 }
    ],
    businessTargets: {
      position: {
        day_fraction: 13 / 31,
        rev: { month: { survival: 5191, stretch1: 6000, stretch2: 7000 }, ytd: { survival: 54598, stretch1: 1, stretch2: 1 }, year: { survival: 57612, stretch1: 1, stretch2: 1 } },
        gp: { month: { survival: 4001, stretch1: 1, stretch2: 1 }, ytd: { survival: 1, stretch1: 1, stretch2: 1 }, year: { survival: 1, stretch1: 1, stretch2: 1 } },
        bills_line: { rev: 4801, gp: 3700 }
      }
    }
  });
  assert.match(html, /data-pos-basis="rev" aria-pressed="true"/);
  assert.match(html, /data-pos-basis="gp" aria-pressed="false"/);
  assert.match(html, /Booked <b>£1,101 revenue<\/b>/);
  assert.match(html, /data-tip="Survival £5,191"/);
  assert.match(html, /data-tip="Bills line £4,801"/);
  assert.match(html, /data-tip="Pace £2,62\d revenue/);
  assert.match(html, /data-tip="Stretch 1 £6,000"/);
});
