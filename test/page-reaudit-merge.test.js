import test from 'node:test';
import assert from 'node:assert/strict';
import {
  replaceQaGateRow,
  replaceSchemaPage,
  skipBrokenLiveFromOptions
} from '../lib/trad-seo-render/page-reaudit.js';

const A = 'https://www.alanranger.com/blog-on-photography/honest-photography-judgement';
const B = 'https://www.alanranger.com/photography-courses';

test('skipBrokenLive: explicit false wins even without extract refresh', () => {
  assert.equal(skipBrokenLiveFromOptions({ skipBrokenLive: false, refreshExtractability: false }), false);
  assert.equal(skipBrokenLiveFromOptions({ skipBrokenLive: true, refreshExtractability: true }), true);
  assert.equal(skipBrokenLiveFromOptions({ refreshExtractability: false }), true);
  assert.equal(skipBrokenLiveFromOptions({
    refreshExtractability: false,
    livePageReaudit: true,
    onlyRescorePageUrls: [A]
  }), false);
});

test('replaceSchemaPage updates only that URL and keeps others', () => {
  const pages = [
    { url: A, hasSchema: false, schemaTypes: [], stale: true },
    { url: B, hasSchema: true, schemaTypes: ['WebPage'] }
  ];
  const next = replaceSchemaPage(pages, {
    url: A,
    hasSchema: true,
    schemaTypes: ['WebPage', 'BlogPosting', 'BreadcrumbList']
  });
  assert.equal(next.length, 2);
  assert.equal(next.find((p) => p.url === A).hasSchema, true);
  assert.equal(next.find((p) => p.url === A).stale, false);
  assert.deepEqual(next.find((p) => p.url === B).schemaTypes, ['WebPage']);
});

test('replaceSchemaPage matches www vs bare host', () => {
  const pages = [{ url: A, hasSchema: false, schemaTypes: [] }];
  const next = replaceSchemaPage(pages, {
    url: A.replace('www.', ''),
    hasSchema: true,
    schemaTypes: ['WebPage']
  });
  assert.equal(next.length, 1);
  assert.equal(next[0].hasSchema, true);
});

test('replaceQaGateRow replaces one row and keeps the rest', () => {
  const payload = {
    status: 'ok',
    data: {
      qaGate: {
        rows: [
          { url: A, status: 'warning', summary: 'old' },
          { url: B, status: 'pass', summary: 'keep' }
        ]
      }
    }
  };
  const next = replaceQaGateRow(payload, { url: A, status: 'pass', summary: 'fresh' });
  const rows = next.data.qaGate.rows;
  assert.equal(rows.length, 2);
  assert.equal(rows.find((r) => r.url === A).summary, 'fresh');
  assert.equal(rows.find((r) => r.url === B).summary, 'keep');
});
