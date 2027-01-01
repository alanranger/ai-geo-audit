import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyOverrideKeywords,
  checkTrackedCannibal
} from '../lib/configIntegrity/checks.mjs';

const zoom = '/photography-lessons-online-121';
const academy = '/free-online-photography-course';

test('override keyword replaces pages_master for check 2', () => {
  const pages = [{
    path: zoom,
    target_class: 'tracked',
    target_keyword: 'photography lessons online'
  }];
  const ov = new Map([[zoom, {
    target_keyword: '1-2-1 photography lessons online',
    target_class: 'tracked'
  }]]);
  const overlaid = applyOverrideKeywords(pages, ov);
  assert.equal(overlaid[0].target_keyword, '1-2-1 photography lessons online');
});

test('check 2 cannibal clears when override matches LOCKED page', () => {
  const pages = [{
    path: zoom,
    target_class: 'tracked',
    target_keyword: 'photography lessons online'
  }];
  const ov = new Map([[zoom, {
    target_keyword: '1-2-1 photography lessons online',
    target_class: 'tracked'
  }]]);
  const locked = new Map([
    ['photography lessons online', { keyword: 'photography lessons online', target_page: academy }],
    ['1-2-1 photography lessons online', { keyword: '1-2-1 photography lessons online', target_page: zoom }]
  ]);
  const findings = checkTrackedCannibal(applyOverrideKeywords(pages, ov), locked);
  assert.equal(findings.length, 0);
});
