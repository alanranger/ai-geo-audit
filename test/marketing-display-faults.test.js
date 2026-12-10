/**
 * Q1018 / Q2047: commercial reschedule day, cancelled placements hidden, channel label from real rows.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { isInactivePlacement, placementStatus } from '../lib/marketing/delivery-status.mjs';
import { storyTasks } from '../lib/marketing/delivery-status-board.mjs';

function browser(files) {
  const win = {};
  const ctx = vm.createContext({
    window: win,
    document: { getElementById: () => null, addEventListener: () => {}, createElement: () => ({}), head: { appendChild: () => {}, insertAdjacentHTML: () => {} } },
    Intl, Date, Number, String, Map, Set, JSON, Math, Promise, Array, Object, console, encodeURIComponent, setTimeout,
    MutationObserver: class { observe() {} }
  });
  for (const f of files) vm.runInContext(fs.readFileSync(new URL(f, import.meta.url), 'utf8'), ctx);
  return win;
}

const KEY = 'gpt-commercial-2026-12-14-property';
const st = (code, extra = {}) => ({ code, label: code, ...extra });
const pl = (placement, at, extra = {}) => ({
  step_key: KEY, placement, planned_at: at, title: 'Property shoot',
  status: st('scheduled', { link: extra.link || `https://meta.example/${placement}` }),
  ...extra
});

test('inactive set covers cancelled, skipped and retired', () => {
  assert.equal(isInactivePlacement({ platform_state: 'cancelled' }), true);
  assert.equal(isInactivePlacement({ stage: 'skipped' }), true);
  assert.equal(isInactivePlacement({ status: { code: 'retired' } }), true);
  assert.equal(isInactivePlacement({ platform_state: 'scheduled' }), false);
});

test('orphan commercial FB/IG sit on 4 Jan 2027; LinkedIn stays 14 Dec', () => {
  const win = browser(['../lib/marketing-schedule-model.js']);
  const placements = [
    pl('facebook_feed', '2027-01-04T12:30:00Z'),
    pl('instagram_feed', '2027-01-04T12:30:00Z'),
    pl('linkedin_feed', '2026-12-14T12:30:00Z')
  ];
  const m = win.mkScheduleModel.build({ items: [], placements, today: '2026-12-10' });
  const fb = m.items.find((x) => x.step_key === KEY && x.row === 'fbig');
  const li = m.items.find((x) => x.step_key === KEY && x.row === 'linkedin');
  assert.equal(fb.day, '2027-01-04');
  assert.equal(li.day, '2026-12-14');
});

test('campaign step on 14 Dec moves to feed planned_at 4 Jan', () => {
  const win = browser(['../lib/marketing-schedule-model.js']);
  const items = [{
    channel: 'facebook', key: `${KEY}|facebook`, title: 'Property shoot', step: 'Property',
    planned: '2026-12-14', planned_at: null, status: 'scheduled', done_at: null
  }];
  const placements = [
    pl('facebook_feed', '2027-01-04T12:30:00Z'),
    pl('instagram_feed', '2027-01-04T12:30:00Z')
  ];
  const m = win.mkScheduleModel.build({ items, placements, today: '2026-12-10' });
  const fb = m.items.find((x) => x.step_key === KEY && x.row === 'fbig');
  assert.equal(fb.day, '2027-01-04');
  assert.equal(m.items.filter((x) => x.step_key === KEY && x.row === 'fbig').length, 1);
});

test('cancelled story produces no task even with a PNG', () => {
  const row = {
    step_key: 'gpt-8w-social-2026-12-14-fbig', placement: 'instagram_story',
    planned_at: '2026-12-14T12:30:00Z', platform_state: 'cancelled', stage: 'cancelled',
    assets: { story: { storage_path: 'stories/pnm.png' } }
  };
  const titles = new Map([[row.step_key, 'Pick n Mix Kick-Starter']]);
  const urls = new Map([['stories/pnm.png', 'https://signed/pnm.png']]);
  assert.deepEqual(storyTasks([row], titles, urls, { now: Date.parse('2026-12-10T12:00:00Z') }), []);
});

test('a live story with no PNG still produces a task (PNG is not a hide-guard)', () => {
  const row = {
    step_key: 'gpt-8w-social-2026-12-14-fbig', placement: 'instagram_story',
    planned_at: '2026-12-14T12:30:00Z', platform_state: 'app_draft', stage: 'prepare', assets: {}
  };
  const titles = new Map([[row.step_key, 'Pick n Mix Kick-Starter']]);
  const [t] = storyTasks([row], titles, new Map(), { now: Date.parse('2026-12-10T12:00:00Z') });
  assert.equal(t.type, 'story_publish');
  assert.equal(t.png, null);
});

test('placementStatus treats platform_state cancelled even when stage is still preview_review', () => {
  const s = placementStatus({
    placement: 'facebook_feed', stage: 'preview_review', platform_state: 'cancelled',
    planned_at: '2026-12-14T12:30:00Z', assets: { editorial: { provider_schedule_eligible_at: '2026-11-15T12:30:00Z' } }
  }, { now: Date.parse('2026-12-10T12:00:00Z') });
  assert.equal(s.code, 'cancelled');
});

const PNM = 'gpt-8w-social-2026-12-14-fbig';
const pnmItem = (ch) => ({
  channel: ch, key: `${PNM}|${ch}`, title: 'Pick n Mix Kick-Starter', step: 'PnM',
  planned: '2026-12-14', planned_at: null, status: 'prep', done_at: null
});
const pnmPl = (placement, extra = {}) => ({
  step_key: PNM, placement, planned_at: '2026-12-14T12:30:00Z', stage: 'preview_review',
  platform_state: extra.platform_state || 'cancelled', status: extra.status || st('waiting_window')
});

test('all-cancelled campaign step produces no schedule card', () => {
  const win = browser(['../lib/marketing-schedule-model.js']);
  const placements = [pnmPl('facebook_feed'), pnmPl('instagram_feed'), pnmPl('instagram_story', { status: st('story_ready') })];
  const m = win.mkScheduleModel.build({ items: [pnmItem('facebook'), pnmItem('instagram')], placements, today: '2026-12-10' });
  assert.equal(m.items.filter((x) => x.step_key === PNM && x.state !== 'resolved').length, 0);
});

test('campaign step with no placements still produces a card', () => {
  const win = browser(['../lib/marketing-schedule-model.js']);
  const m = win.mkScheduleModel.build({ items: [pnmItem('facebook'), pnmItem('instagram')], placements: [], today: '2026-12-10' });
  const row = m.items.find((x) => x.step_key === PNM && x.row === 'fbig');
  assert.ok(row);
  assert.notEqual(row.state, 'resolved');
});

test('cancelled story with active feeds labels Facebook · Instagram without Story', () => {
  const win = browser(['../lib/marketing-schedule-model.js', '../lib/marketing-schedule-list.js']);
  const placements = [
    pnmPl('facebook_feed', { platform_state: 'scheduled', status: st('scheduled', { link: 'https://facebook.com/p' }) }),
    pnmPl('instagram_feed', { platform_state: 'scheduled', status: st('scheduled', { link: 'https://instagram.com/p' }) }),
    pnmPl('instagram_story', { platform_state: 'cancelled', status: st('cancelled') })
  ];
  const m = win.mkScheduleModel.build({ items: [pnmItem('facebook'), pnmItem('instagram')], placements, today: '2026-12-10' });
  const html = win.mkScheduleList.listHtml(m, { range: { from: '2026-12-10', to: '2026-12-20' }, channel: 'all' }, {
    status: (x) => win.mkScheduleList.statusOf(x, { board: { placements } }),
    board: { placements }
  });
  assert.match(html, /Facebook · Instagram/);
  assert.doesNotMatch(html, /Facebook · Instagram · Story/);
  assert.ok(m.items.some((x) => x.step_key === PNM && x.row === 'fbig' && x.state !== 'resolved'));
});

test('cancelled feed placement produces no schedule row', () => {
  const win = browser(['../lib/marketing-schedule-model.js']);
  const placements = [pl('facebook_feed', '2026-12-14T12:30:00Z', { platform_state: 'cancelled', stage: 'cancelled', status: st('cancelled') })];
  const m = win.mkScheduleModel.build({ items: [], placements, today: '2026-12-10' });
  assert.equal(m.items.filter((x) => x.step_key === KEY).length, 0);
});

test('channel line is Facebook · Instagram without Story; two evidence links', () => {
  const win = browser(['../lib/marketing-schedule-model.js', '../lib/marketing-schedule-list.js']);
  const step = 'gpt-photo-critique-2026-12-13';
  const placements = [
    { step_key: step, placement: 'facebook_feed', planned_at: '2026-12-13T12:30:00Z', title: 'Photo Critique', unplanned: true, status: st('scheduled', { link: 'https://facebook.com/p1' }), provider_url: 'https://facebook.com/p1' },
    { step_key: step, placement: 'instagram_feed', planned_at: '2026-12-13T12:30:00Z', title: 'Photo Critique', unplanned: true, status: st('scheduled', { link: 'https://instagram.com/p2' }), provider_url: 'https://instagram.com/p2' }
  ];
  const m = win.mkScheduleModel.build({ items: [], placements, today: '2026-12-10' });
  const html = win.mkScheduleList.listHtml(m, { range: { from: '2026-12-10', to: '2026-12-20' }, channel: 'all' }, {
    status: (x) => win.mkScheduleList.statusOf(x, { board: { placements } }),
    board: { placements }
  });
  assert.match(html, /Facebook · Instagram/);
  assert.doesNotMatch(html, /Facebook · Instagram · Story/);
  assert.match(html, /Facebook scheduled post/);
  assert.match(html, /Instagram scheduled post/);
  assert.equal((html.match(/scheduled post/g) || []).length, 2);
});

test('linkedin row label uses linkedin_feed only', () => {
  const win = browser(['../lib/marketing-schedule-model.js', '../lib/marketing-schedule-list.js']);
  const placements = [
    pl('facebook_feed', '2027-01-04T12:30:00Z'),
    pl('instagram_feed', '2027-01-04T12:30:00Z'),
    pl('linkedin_feed', '2026-12-14T12:30:00Z')
  ];
  const m = win.mkScheduleModel.build({ items: [], placements, today: '2026-12-10' });
  const li = m.items.find((x) => x.step_key === KEY && x.row === 'linkedin');
  const html = win.mkScheduleList.listHtml(m, { range: { from: '2026-12-10', to: '2027-01-10' }, channel: 'all' }, {
    status: (x) => win.mkScheduleList.statusOf(x, { board: { placements } }),
    board: { placements }
  });
  const rowHtml = html.split('mkl-row').find((chunk) => chunk.includes(li.id));
  assert.match(rowHtml, /LinkedIn/);
  assert.doesNotMatch(rowHtml, /Facebook · Instagram/);
});
