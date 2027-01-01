import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOrphanDecision } from '../lib/keyword-ranking/sync-tracked-page-keywords.mjs';

const academy = '/free-online-photography-course';
const zoom = '/photography-lessons-online-121';
const kw = 'photography lessons online';

test('Drop of Zoom leftover keeps Academy LOCKED mapping', () => {
  const byKeyword = {
    [kw]: { keyword: kw, target_page: academy }
  };
  const orphans = [{
    keyword: kw,
    from_page: zoom,
    new_keyword: '1-2-1 photography lessons online',
    status: 'pending'
  }];
  const out = applyOrphanDecision(byKeyword, orphans, kw, 'drop');
  assert.equal(out.orphans[0].status, 'drop');
  assert.equal(out.byKeyword[kw].target_page, academy);
});

test('Drop removes LOCKED row when the orphan page is the locked target', () => {
  const byKeyword = {
    [kw]: { keyword: kw, target_page: zoom }
  };
  const orphans = [{ keyword: kw, from_page: zoom, status: 'pending' }];
  const out = applyOrphanDecision(byKeyword, orphans, kw, 'drop');
  assert.equal(out.byKeyword[kw], undefined);
});
