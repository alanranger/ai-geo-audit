/**
 * Paid Academy members — one source: Academy DB view academy_paid_members_summary.
 * Do not count Memberstack or academy_annual_history in GEO.
 */
export function applyPaidHeadline(row) {
  const annual = Number(row?.annual) || 0;
  const monthly = Number(row?.monthly) || 0;
  return {
    annual,
    monthly,
    paid_total: Number(row?.paid_total) || annual + monthly,
    as_of: row?.as_of || null
  };
}

export async function fetchPaidMembersSummary(sb) {
  const { data, error } = await sb
    .from('academy_paid_members_summary')
    .select('annual, monthly, paid_total, as_of')
    .maybeSingle();
  if (error) throw new Error(`academy_paid_members_summary: ${error.message}`);
  return applyPaidHeadline(data);
}

export async function loadInternalMemberIds(sb) {
  const { data, error } = await sb.from('academy_internal_accounts').select('member_id');
  if (error) throw new Error(`academy_internal_accounts: ${error.message}`);
  return new Set((data || []).map((r) => r.member_id));
}

export function isAcademyInternalMember(memberId, ids) {
  return ids instanceof Set && ids.has(String(memberId || ''));
}

/** Same filter as academy_paid_members_current — tests only. */
export function paidMembersFromCache(rows, internalIds) {
  const ids = internalIds instanceof Set ? internalIds : new Set();
  return (rows || []).filter((m) => {
    if (ids.has(m.member_id)) return false;
    const plan = m.plan_summary || {};
    const status = String(plan.status || '').toUpperCase();
    if (status !== 'ACTIVE' && status !== 'TRIALING') return false;
    return plan.plan_type === 'annual' || plan.plan_type === 'monthly';
  });
}
