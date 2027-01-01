import test from 'node:test';
import assert from 'node:assert/strict';
import { checkGooglePrefers } from '../lib/configIntegrity/checks.mjs';

const locked = new Map([
  ['alpha', { keyword: 'alpha', target_page: '/assigned' }]
]);

function rows(group) {
  return [{ keyword: 'alpha', best_url: 'https://www.alanranger.com/other', best_rank_group: group }];
}

test('preferred page at group 2 is info, not amber', () => {
  const stats = { rankingTop3OnDifferentPage: 0 };
  const findings = checkGooglePrefers(locked, new Map(), rows(2), stats);
  assert.equal(findings.length, 0);
  assert.equal(stats.rankingTop3OnDifferentPage, 1);
});

test('preferred page at group 5 is amber', () => {
  const stats = { rankingTop3OnDifferentPage: 0 };
  const findings = checkGooglePrefers(locked, new Map(), rows(5), stats);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].check, 3);
  assert.equal(findings[0].severity, 'amber');
  assert.equal(stats.rankingTop3OnDifferentPage, 0);
});

test('no ranking row gives no finding', () => {
  const stats = { rankingTop3OnDifferentPage: 0 };
  const findings = checkGooglePrefers(locked, new Map(), [], stats);
  assert.equal(findings.length, 0);
  assert.equal(stats.rankingTop3OnDifferentPage, 0);
});
