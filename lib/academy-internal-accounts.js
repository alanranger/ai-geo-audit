/**
 * Academy internal / Alan test accounts excluded from funnel, CEO brief, Strategy tiles.
 * Member IDs must stay in sync with alanranger-modules/lib/academy-pricing.js INTERNAL_MEMBER_IDS.
 */

export const INTERNAL_MEMBER_IDS = new Set([
  'mem_cmjyljfkm0hxg0sntegon6ghi',
]);

const INTERNAL_EMAILS = new Set([
  'info@alanranger.com',
  'marketing@alanranger.com',
  'ruby@alanranger.com',
]);

export function isInternalAcademyEmail(email) {
  const e = String(email || '').toLowerCase();
  if (!e) return false;
  if (INTERNAL_EMAILS.has(e)) return true;
  return /^marketing\+.+\@alanranger\.com$/.test(e);
}

export function isInternalAcademyMember(row) {
  const id = String(row?.member_id || row?.id || '');
  if (INTERNAL_MEMBER_IDS.has(id)) return true;
  if (id.startsWith('demo_')) return true;
  if (isInternalAcademyEmail(row?.email)) return true;
  if (row?.source === 'internal_test_£0') return true;
  return false;
}