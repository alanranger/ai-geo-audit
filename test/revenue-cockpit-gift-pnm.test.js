/**
 * Q1225: Survival Cockpit maps Booking Sheet 4+5+8+9 to Gift Vouchers & Pick n Mix (net);
 * leftover categories are Unmapped, never dropped.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { MONEY_PAGE_TIERS, synthesiseLegacyTierRevenueFromRow } from '../api/aigeo/revenue-funnel-summary.js';
import { FUNNEL_TIERS, unmappedBookingCats, renderMoneyByTierHtml } from '../lib/money-pages-by-tier.mjs';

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
