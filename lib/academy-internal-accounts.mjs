/**
 * Academy internal member IDs for GEO counts (funnel, CEO, Strategy).
 * Duplicate of Academy INTERNAL_ACCOUNTS — GEO cannot import Academy CJS.
 * Add IDs here when Academy adds a row; do not scatter addresses.
 */
export const ACADEMY_INTERNAL_MEMBER_IDS = Object.freeze([
  'mem_cmjyljfkm0hxg0sntegon6ghi'
]);

const IDS = new Set(ACADEMY_INTERNAL_MEMBER_IDS);

export function isAcademyInternalMember(memberId) {
  return IDS.has(String(memberId || ''));
}
