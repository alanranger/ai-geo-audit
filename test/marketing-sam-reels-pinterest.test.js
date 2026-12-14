/**
 * Q2115: Sam reel series + Pinterest video Pin as its own marketing channel.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { placementStatus } from '../lib/marketing/delivery-status.mjs';
import { readSamReelPlan, planStatus, plannedAtLondon } from '../lib/marketing/sam-reel-plan.mjs';
import { PLACEMENTS, assetKey, stepKey, SERIES } from '../lib/marketing/sam-reel-config.mjs';

function load() {
  const win = { localStorage: { getItem: () => null, setItem() {} } };
  const document = { getElementById: () => null, addEventListener() {}, createElement: () => ({}), head: { appendChild() {}, insertAdjacentHTML() {} } };
  const ctx = vm.createContext({ window: win, document, localStorage: win.localStorage, Intl, Date, Number, String, Map, Set, JSON, Math, Promise, Array, Object, console, encodeURIComponent, setTimeout, MutationObserver: class { observe() {} } });
  for (const f of ['../lib/marketing-schedule-model.js', '../lib/marketing-schedule-list.js']) {
    vm.runInContext(fs.readFileSync(new URL(f, import.meta.url), 'utf8'), ctx);
  }
  return win;
}

test('xlsx has 145 reels; E01 is 15 Dec 2026 and approved from the notes', () => {
  const rows = readSamReelPlan();
  assert.equal(rows.length, 145);
  const e01 = rows.find((r) => r.reel_id === 'E01');
  assert.equal(e01.title, 'Why does my camera get exposure wrong?');
  assert.equal(e01.suggested_date, '2026-12-15');
  assert.equal(e01.plan_status, 'approved');
  assert.equal(e01.built_file, 'E01-why-camera-gets-exposure-wrong-sam-v1.mp4');
  assert.equal(assetKey('E01'), 'video|sam-reel|E01');
  assert.equal(stepKey('E01'), 'sam-reel|E01');
  assert.equal(SERIES, 'Sam reels');
  assert.deepEqual(PLACEMENTS, ['instagram_feed', 'facebook_feed', 'tiktok_video', 'youtube_short', 'pinterest_video_pin']);
  assert.equal(rows.filter((r) => r.suggested_date && r.planned_at).length, 143);
  assert.equal(rows.find((r) => r.reel_id === 'E12').plan_status, 'not_in_final_video');
});

test('plan status: missing is never published; built file without approved is built', () => {
  assert.equal(planStatus({ status: 'Ready to build', notes: '', built_file: '' }), 'planned');
  assert.equal(planStatus({ status: 'Ready to build', notes: '', built_file: 'E02.mp4' }), 'built');
  assert.equal(planStatus({ status: 'Ready to build', notes: 'BUILT and approved 14 Dec', built_file: 'E01.mp4' }), 'approved');
  assert.equal(planStatus({ status: 'not in final video', notes: '', built_file: '' }), 'not_in_final_video');
  assert.ok(!/published/.test(planStatus({ status: 'Ready to build', notes: 'BUILT and approved 14 Dec', built_file: 'E01.mp4' })));
});

test('15 Dec 2026 18:00 is Europe/London, not invented as published', () => {
  const at = plannedAtLondon('2026-12-15');
  assert.equal(new Date(at).toLocaleString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hour12: false }), '18:00');
});

test('Pinterest and Sam reels are their own filters; Facebook does not swallow them', () => {
  const { mkScheduleList: L, mkScheduleModel: M } = load();
  assert.ok(L.CHANNELS.some(([k, l]) => k === 'pinterest' && l === 'Pinterest'));
  assert.ok(L.CHANNELS.some(([k, l]) => k === 'sam_reels' && l === 'Sam reels'));
  assert.equal(M.socialRowOf('pinterest_video_pin'), 'pinterest');
  assert.equal(M.socialRowOf('facebook_feed'), 'fbig');
  const pin = { row: 'pinterest', step_key: 'sam-reel|E01' };
  const fbig = { row: 'fbig', step_key: 'sam-reel|E01' };
  const yt = { row: 'youtube', step_key: 'video|short|negative-space' };
  assert.equal(L.matchChannel(pin, 'pinterest'), true);
  assert.equal(L.matchChannel(pin, 'facebook'), false);
  assert.equal(L.matchChannel(pin, 'youtube'), false);
  assert.equal(L.matchChannel(fbig, 'sam_reels'), true);
  assert.equal(L.matchChannel(yt, 'sam_reels'), false);
  assert.equal(L.matchChannel(pin, 'sam_reels'), true);
});

test('Pinterest has no collector: GPT live check is Published; planned is in preparation', () => {
  const live = placementStatus({
    placement: 'pinterest_video_pin', stage: 'published', platform_state: 'published',
    actual_at: '2026-12-15T18:00:00Z', provider_id: 'pin-real', provider_url: 'https://www.pinterest.com/pin/1', set_by: 'GPT'
  });
  const planned = placementStatus({
    placement: 'pinterest_video_pin', stage: 'prepare', planned_at: '2026-12-15T18:00:00Z'
  });
  assert.equal(live.code, 'published');
  assert.equal(planned.code, 'in_preparation');
  assert.match(live.evidence, /GPT|operator|recorded/i);
});

test('added Pinterest rows sit on Pinterest, not Facebook', () => {
  const { mkScheduleModel: M } = load();
  const m = M.build({
    today: '2026-12-14',
    items: [],
    placements: [
      { step_key: 'sam-reel|E01', placement: 'pinterest_video_pin', planned_at: '2026-12-15T18:00:00Z', title: 'Why does my camera get exposure wrong?', status: { code: 'in_preparation' } },
      { step_key: 'sam-reel|E01', placement: 'facebook_feed', planned_at: '2026-12-15T18:00:00Z', title: 'Why does my camera get exposure wrong?', status: { code: 'in_preparation' } }
    ]
  });
  const rows = m.items.map((x) => [x.row, x.step_key]);
  assert.ok(rows.some(([r, k]) => r === 'pinterest' && k === 'sam-reel|E01'));
  assert.ok(rows.some(([r, k]) => r === 'fbig' && k === 'sam-reel|E01'));
  assert.ok(!m.items.some((x) => x.row === 'fbig' && x.step_key === 'sam-reel|E01' && /pinterest/.test(x.id)));
});
