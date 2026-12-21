import test from 'node:test';
import assert from 'node:assert/strict';
import { marketingWeekWindow, mapMktChannel, mapSaleChannel } from '../lib/ceo-weekly/slim-mkt.js';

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