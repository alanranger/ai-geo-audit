import test from 'node:test';
import assert from 'node:assert/strict';
import { marketingWeekWindow, mapMktChannel, mapSaleChannel, figChange, publishedInWeek, adsWeekTotals } from '../lib/ceo-weekly/slim-mkt.js';
import { eventKeysFromFeatured } from '../lib/marketing/placement-event.mjs';

test('marketing week window: 14–20 Dec when as-of 21 Dec', () => {
  const w = marketingWeekWindow('2026-12-21');
  assert.deepEqual(w, {
    from: '2026-12-14',
    to: '2026-12-20',
    prevFrom: '2026-12-07',
    prevTo: '2026-12-13'
  });
});

test('GA4 channel mapping for marketing channels', () => {
  assert.equal(mapMktChannel('chatgpt', 'cpc'), 'chatgpt_ads');
  assert.equal(mapMktChannel('chatgpt', 'organic'), null);
  assert.equal(mapMktChannel('squarespace', 'email'), 'email');
  assert.equal(mapMktChannel('m.facebook.com', 'referral'), 'facebook');
  assert.equal(mapMktChannel('l.instagram.com', 'referral'), 'instagram');
  assert.equal(mapMktChannel('pinterest', 'referral'), 'pinterest');
  assert.equal(mapMktChannel('youtube', 'referral'), 'youtube');
  assert.equal(mapMktChannel('linkedin', 'referral'), 'linkedin');
  assert.equal(mapMktChannel('tiktok', 'referral'), 'tiktok');
  assert.equal(mapMktChannel('google', 'organic'), null);
});

test('booking source maps onto marketing channels', () => {
  assert.equal(mapSaleChannel('ChatGPT Ads'), 'chatgpt_ads');
  assert.equal(mapSaleChannel('Email'), 'email');
  assert.equal(mapSaleChannel('Existing'), null);
  assert.equal(mapSaleChannel('Google'), null);
});

test('figChange uses percent when last week ≥ 20, else a count', () => {
  assert.equal(figChange(2884, 3416).text, '▼16%');
  assert.equal(figChange(49, 79).text, '▼38%');
  assert.equal(figChange(1293, 165).text, '▲684%');
  assert.equal(figChange(6, 2).text, '▲4');
  assert.equal(figChange(10, null).text, '');
});

test('publishedInWeek counts actual_at only', () => {
  const places = [
    { placement: 'tiktok_video', stage: 'published', actual_at: '2026-12-14T12:00:00Z' },
    { placement: 'tiktok_video', stage: 'published', planned_at: '2026-12-18T18:00:00Z' }
  ];
  assert.equal(publishedInWeek(places, 'tiktok', '2026-12-14', '2026-12-20'), 1);
});

test('ads week totals sum spend clicks impressions in the window', () => {
  const t = adsWeekTotals([
    { date: '2026-12-14', spend: 4, clicks: 4, impressions: 308 },
    { date: '2026-12-21', spend: 9, clicks: 9, impressions: 900 }
  ], '2026-12-14', '2026-12-20');
  assert.equal(t.spend, 4);
  assert.equal(t.clicks, 4);
  assert.equal(t.impressions, 308);
});

test('event keys from featured drop moment covers', () => {
  const keys = eventKeysFromFeatured(
    [{ event_key: '2026-12-20|/norfolk' }, { date: '2026-12-28', url: '/macro' }],
    ['m1']
  );
  assert.deepEqual(keys, ['2026-12-20|/norfolk', '2026-12-28|/macro']);
});