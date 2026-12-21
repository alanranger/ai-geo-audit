import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyStepCompleteness,
  assessSchemaQaSave,
  mergeSchemaQaGate
} from '../lib/ceo-weekly/step-completeness.js';
import { schemaQaSnapshotCheck } from '../lib/fault-monitor/site-checks.js';

test('mergeSchemaQaGate keeps pagesChecked equal to row count', () => {
  const rows = Array.from({ length: 4 }, (_, i) => ({ url: `https://example.com/${i}`, status: 'pass' }));
  const gate = mergeSchemaQaGate({ source: 'schema-audit', mode: 'full' }, rows);
  assert.equal(gate.pagesChecked, 4);
  assert.equal(gate.rows.length, 4);
  assert.equal(gate.passPages, 4);
});

test('truncated schema_qa save is ok:false', () => {
  const raw = {
    ok: true,
    done: true,
    body: { auditPages: 10, qaRowsSaved: 10, candidateTotal: 460, saved: { ok: true } }
  };
  const out = applyStepCompleteness('schema_qa', raw);
  assert.equal(out.ok, false);
  assert.match(out.error, /schema_qa_incomplete/);
});

test('assessSchemaQaSave detects pagesChecked vs rows mismatch', () => {
  const bad = assessSchemaQaSave({ data: { qaGate: { pagesChecked: 460, rows: [{ url: '/a', status: 'pass' }] } } }, 460);
  assert.equal(bad.complete, false);
});

test('D8 faults when snapshot rows disagree with pagesChecked', async () => {
  const sb = {
    from() {
      return {
        select() {
          return {
            eq() { return this; },
            maybeSingle: async () => ({
              data: {
                updated_at: '2026-12-21T11:32:26Z',
                payload: { data: { qaGate: { pagesChecked: 460, rows: Array.from({ length: 10 }, () => ({ status: 'pass' })) } } }
              }
            })
          };
        }
      };
    }
  };
  const r = await schemaQaSnapshotCheck(sb);
  assert.equal(r.length, 1);
  assert.equal(r[0].check, 'D8');
  assert.equal(r[0].status, 'fault');
});