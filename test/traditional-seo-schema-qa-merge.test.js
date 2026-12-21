import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chooseBestQaSnapshotPayload,
  evaluationCacheOlderThanAudit,
  mergeSchemaQaBodies,
  qaPayloadNeedsSupabaseFallback
} from '../lib/traditional-seo-schema-qa-merge.js';

test('mergeSchemaQaBodies: larger remote wins over fresher local cache timestamp (Q2105)', () => {
  const local = {
    status: 'ok',
    __cacheSavedAt: Date.now(),
    data: {
      qaGate: {
        pagesChecked: 260,
        rows: Array.from({ length: 260 }, (_, i) => ({ url: `https://www.example.com/p-${i}`, status: 'pass' }))
      }
    }
  };
  const remote = {
    status: 'ok',
    meta: { generatedAt: '2026-12-20T10:00:00.000Z' },
    data: {
      qaGate: {
        pagesChecked: 460,
        rows: Array.from({ length: 460 }, (_, i) => ({ url: `https://www.example.com/p-${i}`, status: 'pass' }))
      }
    }
  };
  const merged = mergeSchemaQaBodies(local, remote, (u) => u);
  assert.equal(merged.data.qaGate.rows.length, 460);
  assert.equal(merged.data.qaGate.pagesChecked, 460);
});

test('chooseBestQaSnapshotPayload prefers more rows over mode label', () => {
  const snap = {
    full: { payload: { status: 'ok', data: { qaGate: { rows: Array.from({ length: 200 }, () => ({ status: 'pass' })) } } } },
    sample: { payload: { status: 'ok', data: { qaGate: { rows: Array.from({ length: 460 }, () => ({ status: 'pass' })) } } } }
  };
  assert.equal(chooseBestQaSnapshotPayload(snap).data.qaGate.rows.length, 460);
});

test('mergeSchemaQaBodies: null-status remote 460 beats local 260 (live snapshot shape)', () => {
  const local = {
    status: 'ok',
    __cacheSavedAt: Date.now(),
    data: {
      qaGate: {
        rows: Array.from({ length: 260 }, (_, i) => ({ url: `https://www.example.com/p-${i}`, status: 'pass' }))
      }
    }
  };
  const remote = {
    data: {
      qaGate: {
        pagesChecked: 460,
        rows: Array.from({ length: 460 }, (_, i) => ({ url: `https://www.example.com/p-${i}`, status: 'pass' }))
      }
    }
  };
  const merged = mergeSchemaQaBodies(local, remote, (u) => u);
  assert.equal(merged.data.qaGate.rows.length, 460);
  assert.equal(merged.status, 'ok');
});

test('qaPayloadNeedsSupabaseFallback when local row count below audit urls', () => {
  const qa = { status: 'ok', data: { qaGate: { rows: Array.from({ length: 260 }, () => ({})) } } };
  assert.equal(qaPayloadNeedsSupabaseFallback(qa, 460), true);
  assert.equal(qaPayloadNeedsSupabaseFallback(qa, 260), false);
});

test('evaluationCacheOlderThanAudit', () => {
  assert.equal(
    evaluationCacheOlderThanAudit('2026-12-11T00:00:00Z', '2026-12-21T16:15:00Z'),
    true
  );
  assert.equal(
    evaluationCacheOlderThanAudit('2026-12-22T00:00:00Z', '2026-12-21T16:15:00Z'),
    false
  );
});