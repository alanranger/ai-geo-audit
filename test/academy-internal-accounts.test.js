import test from 'node:test';
import assert from 'node:assert/strict';
import { isAcademyInternalMember } from '../lib/academy-internal-accounts.mjs';
import { academyHeadlineCounts } from '../lib/ceo-weekly/slim-data.js';

test('Hotmail test member id is internal', () => {
  assert.equal(isAcademyInternalMember('mem_cmjyljfkm0hxg0sntegon6ghi'), true);
  assert.equal(isAcademyInternalMember('mem_real_customer'), false);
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
  assert.equal(academyHeadlineCounts(members, '2026-12-21').annual_paid, 1);
});
