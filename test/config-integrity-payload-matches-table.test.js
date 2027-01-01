import test from 'node:test';
import assert from 'node:assert/strict';
import { formatIntegrityRunPayload } from '../lib/configIntegrity/formatRunPayload.mjs';

test('chip count follows findings array, not a stale stats.findingCount', () => {
  const payload = formatIntegrityRunPayload({
    id: 'run-new',
    run_at: '2027-01-01T18:32:04.632Z',
    run_source: 'dashboard',
    chip_rag: 'amber',
    finding_count: 42,
    structural_count: 1,
    stats: { findingCount: 42, structuralCount: 1, advisoryCount: 41 },
    findings: [
      { check: 3, subject: 'hire a photographer' },
      { check: 2, subject: '/photography-lessons-online-121' }
    ]
  });
  assert.equal(payload.findings.length, 2);
  assert.equal(payload.stats.findingCount, 2);
  assert.equal(payload.stats.structuralCount, 0);
  assert.equal(payload.stats.advisoryCount, 2);
  assert.equal(payload.chipRag, 'amber');
});

test('empty run is green zero', () => {
  const payload = formatIntegrityRunPayload(null);
  assert.equal(payload.stats.findingCount, 0);
  assert.equal(payload.findings.length, 0);
  assert.equal(payload.chipRag, 'green');
});
