import test from 'node:test';
import assert from 'node:assert/strict';
import { academyHeadlineCounts } from '../lib/ceo-weekly/slim-data.js';
import { academyTile } from '../lib/strategy-insights/mix.mjs';
import { renderSlimBriefHtml } from '../lib/ceo-weekly/slim-brief.js';

test('Paid Academy members total is annual + monthly', () => {
  const c = academyHeadlineCounts([
    { plan_summary: { plan_type: 'annual', status: 'ACTIVE', is_paid: true, current_period_end: '2027-06-01' } },
    { plan_summary: { plan_type: 'monthly', status: 'ACTIVE', is_paid: true, current_period_end: '2027-01-10' } }
  ], '2026-12-30');
  assert.equal(c.annual_paid, 1);
  assert.equal(c.monthly_paid, 1);
  assert.equal(c.paid_total, 2);
});

test('Strategy mix tile labels Paid Academy members with the annual/monthly split', () => {
  const t = academyTile({
    academy: { paying: 26, paying_annual: 26, paying_monthly: 0, available: true, members: 26 },
    txns: [],
    today: '2026-12-30'
  });
  assert.equal(t.headline.label, 'Paid Academy members');
  assert.equal(t.headline.value, '26');
  assert.equal(t.numbers.paying_annual, 26);
  assert.equal(t.numbers.paying_monthly, 0);
});

test('Slim CEO brief uses Paid Academy members wording', () => {
  const html = renderSlimBriefHtml({
    generated_at: '2026-12-30T11:00:00Z',
    academy: { trials_active: 6, trials_ending_30d: 2, annual_paid: 26, monthly_paid: 0, paid_total: 26, complimentary: 2 },
    sales_tab: { month: 12, mtd: 0, month_target: 1, ytd_actual: 0, ytd_target: 1, ytd_var: 0, ytd_pct: 0 }
  });
  assert.match(html, /Paid Academy members/);
  assert.match(html, /26 annual · 0 monthly/);
});
