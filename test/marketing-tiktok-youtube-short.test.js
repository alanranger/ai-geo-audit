/**
 * Q1140: TikTok and YouTube Short are their own social placements (not Facebook/Instagram).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { placementStatus } from '../lib/marketing/delivery-status.mjs';

function load() {
  const win = { localStorage: { getItem: () => null, setItem() {} } };
  const document = { getElementById: () => null, addEventListener() {}, createElement: () => ({}), head: { appendChild() {}, insertAdjacentHTML() {} } };
  const ctx = vm.createContext({ window: win, document, localStorage: win.localStorage, Intl, Date, Number, String, Map, Set, JSON, Math, Promise, Array, Object, console, encodeURIComponent, setTimeout, MutationObserver: class { observe() {} } });
  for (const f of ['../lib/marketing-schedule-model.js', '../lib/marketing-schedule-list.js']) {
    vm.runInContext(fs.readFileSync(new URL(f, import.meta.url), 'utf8'), ctx);
  }
  return win;
}

test('labels are exactly TikTok and YouTube Short; YouTube content filter stays separate', () => {
  const { mkScheduleList: L, mkScheduleModel: M } = load();
  assert.ok(L.CHANNELS.some(([k, l]) => k === 'tiktok' && l === 'TikTok'));
  assert.ok(L.CHANNELS.some(([k, l]) => k === 'youtube_short' && l === 'YouTube Short'));
  assert.ok(L.CHANNELS.some(([k, l]) => k === 'youtube' && l === 'YouTube'));
  assert.equal(M.socialRowOf('tiktok_video'), 'tiktok');
  assert.equal(M.socialRowOf('youtube_short'), 'youtube_short');
  assert.equal(M.socialRowOf('facebook_feed'), 'fbig');
  assert.equal(M.socialRowOf('linkedin_feed'), 'linkedin');
});

test('Facebook / Instagram / YouTube filters do not include the new placements', () => {
  const { mkScheduleList: L } = load();
  const tiktok = { row: 'tiktok', step_key: 'gpt-negative-space-tiktok-2026-12-14' };
  const ytShort = { row: 'youtube_short', step_key: 'as-negative-space-yt-short-2026-12-11' };
  const fbig = { row: 'fbig', step_key: 'gpt-negative-space-reel-2026-12-13' };
  const yt = { row: 'youtube', step_key: 'video|short|negative-space' };
  assert.equal(L.matchChannel(tiktok, 'tiktok'), true);
  assert.equal(L.matchChannel(tiktok, 'facebook'), false);
  assert.equal(L.matchChannel(tiktok, 'instagram'), false);
  assert.equal(L.matchChannel(tiktok, 'youtube'), false);
  assert.equal(L.matchChannel(ytShort, 'youtube_short'), true);
  assert.equal(L.matchChannel(ytShort, 'youtube'), false);
  assert.equal(L.matchChannel(yt, 'youtube_short'), false);
  assert.equal(L.matchChannel(fbig, 'tiktok'), false);
});

test('added unplanned rows sit on their own channel, not Facebook + Instagram', () => {
  const { mkScheduleModel: M } = load();
  const m = M.build({
    today: '2026-12-13',
    items: [],
    placements: [
      { step_key: 'gpt-negative-space-tiktok-2026-12-14', placement: 'tiktok_video', planned_at: '2026-12-14T19:00:00Z', unplanned: true, title: 'Negative space', status: { code: 'published' } },
      { step_key: 'as-negative-space-yt-short-2026-12-11', placement: 'youtube_short', planned_at: '2026-12-12T20:22:30Z', unplanned: true, title: 'Negative space', status: { code: 'published' } },
      { step_key: 'gpt-negative-space-reel-2026-12-13', placement: 'instagram_feed', planned_at: '2026-12-13T18:30:00Z', unplanned: true, title: 'Negative space', status: { code: 'scheduled' } }
    ]
  });
  const rows = m.items.map((x) => [x.row, x.step_key]);
  assert.ok(rows.some(([r, k]) => r === 'tiktok' && k === 'gpt-negative-space-tiktok-2026-12-14'));
  assert.ok(rows.some(([r, k]) => r === 'youtube_short' && k === 'as-negative-space-yt-short-2026-12-11'));
  assert.ok(rows.some(([r, k]) => r === 'fbig' && k === 'gpt-negative-space-reel-2026-12-13'));
  assert.ok(!m.items.some((x) => x.row === 'fbig' && /tiktok|yt-short/.test(x.step_key)));
});

test('published TikTok and YouTube Short live-check as Published, not Meta', () => {
  const tiktok = placementStatus({
    placement: 'tiktok_video', stage: 'published', platform_state: 'published',
    actual_at: '2026-12-13T11:29:00Z', provider_id: '7718749215303683350',
    provider_url: 'https://www.tiktok.com/@alanranger/video/7718749215303683350', set_by: 'Alan'
  });
  const yt = placementStatus({
    placement: 'youtube_short', stage: 'published', platform_state: 'published',
    actual_at: '2026-12-12T20:22:30Z', provider_url: 'https://youtube.com/shorts/QwU2UfnEQkM', set_by: 'AS'
  });
  assert.equal(tiktok.code, 'published');
  assert.equal(yt.code, 'published');
  assert.match(tiktok.evidence, /Alan/);
});
