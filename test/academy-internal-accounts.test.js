import test from 'node:test';
import assert from 'node:assert/strict';
import { isAcademyInternalMember } from '../lib/academy-internal-accounts.mjs';
import { academyHeadlineCounts } from '../lib/ceo-weekly/slim-data.js';
import { paidMembersFromCache, applyPaidHeadline } from '../lib/academy-paid-headline.mjs';

const INTERNAL = new Set(['mem_cmjyljfkm0hxg0sntegon6ghi']);

test('Hotmail test member id is internal when loaded from the Academy table', () => {
  assert.equal(isAcademyInternalMember('mem_cmjyljfkm0hxg0sntegon6ghi', INTERNAL), true);
  assert.equal(isAcademyInternalMember('mem_real_customer', INTERNAL), false);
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
  assert.equal(academyHeadlineCounts(members, '2026-12-21', INTERNAL).annual_paid, 1);
});

test('paid view rule: complimentary + internal + monthly = 1 paid', () => {
  const rows = [
    { member_id: 'mem_comp', plan_summary: { plan_type: null, status: 'ACTIVE', is_paid: 'false' } },
    { member_id: 'mem_cmjyljfkm0hxg0sntegon6ghi', plan_summary: { plan_type: 'annual', status: 'ACTIVE' } },
    { member_id: 'mem_month', plan_summary: { plan_type: 'monthly', status: 'ACTIVE' } }
  ];
  const paid = paidMembersFromCache(rows, INTERNAL);
  assert.equal(paid.length, 1);
  assert.equal(paid[0].member_id, 'mem_month');
  assert.deepEqual(applyPaidHeadline({ annual: 0, monthly: 1, paid_total: 1 }), {
    annual: 0, monthly: 1, paid_total: 1, as_of: null
  });
});
