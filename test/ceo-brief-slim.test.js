import test from 'node:test';
import assert from 'node:assert/strict';
import { renderCeoWeeklyHtml } from '../lib/ceo-weekly/email.js';
import { countLabel } from '../lib/ceo-weekly/shared.js';
import {
  likeForLikeWindows, sumAiSessions, categoryGaps, voucherSeasonLive, isFirstMonday,
  academyHeadlineCounts, assessSalesHold, SHEET_MAX_AGE_DAYS, fillHeader, strategyPace,
  shortEventName, matchSaleDate, overduePhrase
} from '../lib/ceo-weekly/slim-data.js';
import { isRefundedAttendee } from '../lib/ceo-weekly/pipeline.js';
import { weekSalesSummary } from '../lib/ceo-weekly/front-page.js';

test('like-for-like AI windows: 1–20 Dec vs 1–20 Nov from as-of 21 Dec', () => {
  const w = likeForLikeWindows('2026-12-21');
  assert.deepEqual(w, { curFrom: '2026-12-01', curTo: '2026-12-20', prevFrom: '2026-11-01', prevTo: '2026-11-20' });
});

test('AI sessions drop chatgpt cpc/paid and keep organic assistants', () => {
  const rows = [
    { date: '2026-12-10', source: 'chatgpt', medium: 'organic', sessions: 100 },
    { date: '2026-12-10', source: 'chatgpt', medium: 'cpc', sessions: 50 },
    { date: '2026-12-10', source: 'chatgpt', medium: 'paid', sessions: 20 },
    { date: '2026-12-10', source: 'perplexity', medium: 'referral', sessions: 5 },
    { date: '2026-11-10', source: 'chatgpt', medium: 'organic', sessions: 112 }
  ];
  assert.equal(sumAiSessions(rows, '2026-12-01', '2026-12-20'), 105);
  assert.equal(sumAiSessions(rows, '2026-11-01', '2026-11-20'), 112);
});

test('category gaps drop transfers and under-£100, worst first', () => {
  const rows = categoryGaps([
    { label: 'Workshops', mtd: 200, target_month: 800, transfer: false },
    { label: 'Prints', mtd: 110, target_month: 100, transfer: false },
    { label: 'transfer', mtd: -400, target_month: -100, transfer: true }
  ]);
  assert.deepEqual(rows.map((r) => r.label), ['Workshops']);
  assert.equal(rows[0].gap, -600);
});

test('countLabel uses singular when count is 1', () => {
  assert.equal(countLabel(1, 'post', 'posts'), '1 post');
  assert.equal(countLabel(2, 'post', 'posts'), '2 posts');
  assert.equal(countLabel(1, 'unsubscribe', 'unsubscribes'), '1 unsubscribe');
});

test('slim email renders singular count labels (1 sale, 1 post)', () => {
  const html = renderCeoWeeklyHtml({
    generated_at: '2026-12-28T09:00:00Z',
    week_start: '2026-12-28',
    sales_tab: { available: true, month: 12, mtd: 100, month_target: 5000, categories: [] },
    week_sales: { count: 1, total: 149, items: [{ label: 'Test', amount: 149 }] },
    slim: { asOfYmd: '2026-12-28' },
    marketing_week: {
      visits: { total: 1, by: { tiktok: 1 } },
      prevVisits: { total: 0, by: {} },
      sales: { count: 1, total: 149, mktCount: 1, mktGbp: 149, bySrc: { Stripe: { n: 1, gbp: 149 } }, byCh: {} },
      plan: { published: 1, planned: 1, cancelled: 0, failed: 0 },
      posts: [], places: [], daily: [], emails: [], yt: [],
      week: { from: '2026-12-21', to: '2026-12-27', prevFrom: '2026-12-14', prevTo: '2026-12-20' }
    }
  });
  assert.match(html, /1 sale/);
  assert.doesNotMatch(html, /1 sales/);
  assert.doesNotMatch(html, /Gift voucher push/);
  assert.match(html, /5 · December by category/);
});

test('category section heading follows sales_tab month (January)', () => {
  const html = renderCeoWeeklyHtml({
    generated_at: '2027-01-05T09:00:00Z',
    sales_tab: { available: true, month: 1, categories: [] },
    slim: { asOfYmd: '2027-01-05' }
  });
  assert.match(html, /5 · January by category/);
});

test('gift voucher block is off on 28 Dec when as-of is slim.asOfYmd (not wall clock)', () => {
  const html = renderCeoWeeklyHtml({
    generated_at: '2026-12-21T18:00:00Z',
    slim: { asOfYmd: '2026-12-28', voucher: { thisSeason: 1, lastSeason: 1 } },
    sales_tab: { available: true, month: 12, categories: [] }
  });
  assert.doesNotMatch(html, /Gift voucher push/);
});

test('gift voucher block is off after 24 Dec; first Monday is day 1–7', () => {
  assert.equal(voucherSeasonLive('2026-12-21'), true);
  assert.equal(voucherSeasonLive('2026-12-25'), false);
  assert.equal(voucherSeasonLive('2026-12-28'), false);
  assert.equal(isFirstMonday('2026-12-07'), true);
  assert.equal(isFirstMonday('2026-12-21'), false);
});

test('Academy 2×2 uses expiry_date / current_period_end in the next 30 days', () => {
  const members = [
    { plan_summary: { plan_type: 'trial', status: 'ACTIVE', expiry_date: '2026-12-28' } },
    { plan_summary: { plan_type: 'trial', status: 'ACTIVE', expiry_date: '2027-02-01' } },
    { plan_summary: { plan_type: 'annual', status: 'ACTIVE', is_paid: true, current_period_end: '2027-01-10' } },
    { plan_summary: { plan_type: 'annual', status: 'ACTIVE', is_paid: true, current_period_end: '2027-06-01' } },
    { plan_summary: { plan_type: 'annual', status: 'ACTIVE', is_paid: false, current_period_end: '2027-01-05' } }
  ];
  const c = academyHeadlineCounts(members, '2026-12-21');
  assert.deepEqual(c, {
    trials_active: 2,
    trials_ending_30d: 1,
    annual_paid: 2,
    monthly_paid: 0,
    paid_total: 2,
    annual_renewing_30d: 1,
    monthly_renewing_30d: 0,
    complimentary: 1
  });
});

test('Academy headline drops the Hotmail test member id', () => {
  const members = [
    {
      member_id: 'mem_cmjyljfkm0hxg0sntegon6ghi',
      plan_summary: { plan_type: 'annual', status: 'ACTIVE', is_paid: true, current_period_end: '2027-01-10' }
    },
    {
      member_id: 'mem_real_customer',
      plan_summary: { plan_type: 'annual', status: 'ACTIVE', is_paid: true, current_period_end: '2027-06-01' }
    }
  ];
  const c = academyHeadlineCounts(members, '2026-12-21');
  assert.equal(c.annual_paid, 1);
});

test('hold is only sales/bookings: sheet > 8 days or revenue_sync fail', () => {
  assert.equal(SHEET_MAX_AGE_DAYS, 8);
  const ok = assessSalesHold({
    asOfYmd: '2026-12-21', sheetUploaded: '2026-12-16T10:00:00Z',
    steps: [{ key: 'revenue_sync', ok: true }], csvSyncOk: true, bookingsSourceOk: true
  });
  assert.equal(ok.held, false);
  const stale = assessSalesHold({
    asOfYmd: '2026-12-21', sheetUploaded: '2026-12-10T10:00:00Z',
    steps: [{ key: 'revenue_sync', ok: true }], csvSyncOk: true, bookingsSourceOk: true
  });
  assert.ok(stale.failures.some((f) => f.id === 'booking_sheet_age'));
});

test('places to fill counts only events that already have bookings', () => {
  const rows = [
    { booked: 2, cap: 6, taken: 200 },
    { booked: 0, cap: 4, taken: 0 },
    { booked: 1, cap: 3, taken: 50 }
  ];
  const h = fillHeader(rows);
  assert.equal(h.places, 4 + 2);
  assert.equal(h.bookedEvents, 2);
});

test('strategy section 6 uses the 11 roadmap KPIs not the F-scorecard rows', () => {
  const kpis = [
    { status: 'ok' }, { status: 'watch' }, { status: 'needs_plans' }, { status: 'n/a' }
  ];
  const big = Array.from({ length: 10 }, () => ({ status: 'watch' }));
  assert.deepEqual(strategyPace({ kpis }), { on: 1, off: 1, early: 2, overdue: 0 });
  assert.equal(strategyPace({ kpi_scorecard: big }).off, 10);
});

test('refunded workshop attendee is excluded from pipeline matches', () => {
  assert.equal(isRefundedAttendee({ client_name: 'Ann', source: 'Refunded' }), true);
  assert.equal(isRefundedAttendee({ client_name: 'Bob', source: 'Stripe' }), false);
});

test('week sales list keeps the event date on the line', () => {
  const s = weekSalesSummary([
    { amount: 149, event_label: 'Beginners course 11 Jan', category_order: 1 }
  ]);
  assert.equal(s.items[0].date, '11 Jan');
  assert.equal(s.items[0].label.length > 0, true);
});

test('slim email is one column with 7 sections and no v7 headline strip', () => {
  const html = renderCeoWeeklyHtml({
    generated_at: '2026-12-21T12:00:00Z',
    week_start: '2026-12-21',
    sales_tab: { available: true, month: 12, mtd: 1000, month_target: 5000, ytd_actual: 40000, ytd_target: 50000, ytd_var: -10000, ytd_pct: -20, working_days_left: 8, per_day_needed: 200, working_days_elapsed: 14, working_days_month: 22, on_pace_visible: true, on_pace_for: 1571, categories: [{ label: 'Workshops', mtd: 100, target_month: 800, transfer: false }] },
    pipeline: { windows: [{ key: 'w0', rows: [{ name: 'Devon', date: '2026-12-28', booked: 2, cap: 6, taken: 200, due: 50, who: [{ name: 'Ann B' }] }], people: 2, events: 1, taken: 200 }], next90: { people: 2, events: 1 } },
    academy: { trials_active: 6, trials_ending_30d: 6, annual_paid: 26, monthly_paid: 0, paid_total: 26, annual_renewing_30d: 4, complimentary: 2 },
    academy_front: { conv_mtd: 0 },
    week_sales: { count: 1, total: 149, items: [{ label: 'Beginners course', amount: 149, date: '11 Jan' }] },
    slim: { asOfYmd: '2026-12-21', ai_visits: { cur: 105, prev: 112, pct: (105 - 112) / 112, bookings: 0 }, voucher: { thisSeason: 400, lastSeason: 900 } },
    acquisition: { gsc_clicks: { value: 100 } },
    rankings: { page1: 61, tracked: 94, avg_position: 7.5 },
    marketing_week: {
      visits: { total: 10, by: { instagram: 5 } },
      prevVisits: { total: 8, by: {} },
      sales: { count: 1, total: 149, mktCount: 0, mktGbp: 0, bySrc: { Stripe: { n: 1, gbp: 149 } } },
      plan: { published: 1, planned: 1, cancelled: 0, failed: 0 },
      posts: [], daily: [], emails: [], yt: [], week: { from: '2026-12-14', to: '2026-12-20' }
    },
    section_g: { booking_sheet_uploaded: '2026-12-16T10:00:00Z' },
    brief_gate: { held: false, failures: [] }
  });
  assert.match(html, /max-width:600px/);
  assert.match(html, /1 · Headline/);
  assert.match(html, /2 · New sales this week/);
  assert.match(html, /3 · Gift voucher push/);
  assert.match(html, /4 · Events and places to fill, next 90 days/);
  assert.match(html, /5 · December by category/);
  assert.match(html, /6 · SEO &amp; AI/);
  assert.match(html, /7 · Marketing &amp; social · this week/);
  assert.match(html, /Beginners course · 11 Jan/);
  assert.match(html, /ChatGPT ads not counted/);
  assert.match(html, /All data fresh/);
  assert.match(html, /background:#fff/);
  assert.match(html, /width:100%;max-width:600px/);
  assert.match(html, />Left</);
  assert.match(html, /width:50%/);
  assert.doesNotMatch(html, /width="600"/);
  assert.doesNotMatch(html, /border-top:4px solid/);
  assert.doesNotMatch(html, /6 · Strategy/);
  assert.doesNotMatch(html, /7 · SEO &amp; AI summary/);
  assert.doesNotMatch(html, /GP, 3-month average/);
  assert.doesNotMatch(html, /Money signals/);
  assert.doesNotMatch(html, /5 · System health/);
  assert.doesNotMatch(html, /how actions are chosen/);
  const late = renderCeoWeeklyHtml({ generated_at: '2026-12-26T12:00:00Z', slim: { asOfYmd: '2026-12-26' } });
  assert.doesNotMatch(late, /Gift voucher push/);
});

test('short event names strip workshop fluff and cap length', () => {
  assert.equal(shortEventName('Chesterton Windmill Sunset Photo Workshop | January 2027'), 'Chesterton Sunset');
  assert.equal(shortEventName('Suffolk Landscape Photography Workshop - Long Exposure residential'), 'Suffolk Long Exposure');
  assert.equal(shortEventName('Landscape Photography Snowdonia Photography Workshop residential'), 'Snowdonia');
  assert.equal(shortEventName('Lake Vyrnwy residential'), 'Lake Vyrnwy');
  assert.equal(shortEventName('Beginners course (3 wks)'), 'Beginners course');
});

test('sale date matches pipeline when the txn label has no date', () => {
  const rows = [
    { name: 'Beginners course (3 wks)', date: '2027-01-11' },
    { name: 'Chesterton Windmill Sunset Photo Workshop | January 2027', date: '2027-01-09' }
  ];
  assert.equal(matchSaleDate('3wk Camera Course', rows), '2027-01-11');
  assert.equal(matchSaleDate('Chesterton', rows), '2027-01-09');
  assert.equal(matchSaleDate('product shoot', rows), null);
});

test('overdue copy is singular for one action', () => {
  assert.equal(overduePhrase(1), '1 quarter action overdue');
  assert.equal(overduePhrase(2), '2 quarter actions overdue');
});

test('average position shows last week and worse when the number rose', () => {
  const html = renderCeoWeeklyHtml({
    rankings: { avg_position: 7.8, wow: { avg_position: { delta: 1.2 } }, page1: 61, tracked: 94 }
  });
  assert.match(html, /7\.8 \(was 6\.6\)/);
  assert.match(html, /1\.2 worse/);
});
