/**
 * Marketing tab three sections (QUESTION-2026-11-08 waiting / planned / results):
 *  - Results: one row per post (FB / IG / Story of the same step grouped), emails only with provider evidence, and
 *    unknown figures stay unknown ("collecting" / "awaiting manual entry" / "—"), never 0;
 *  - Waiting on you: Alan-only (GPT / Claude-owned actions, superseded / cancelled items never listed).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { emailRows, emailStatusOf, placementRows, postRows, postStatusOf, shortWhat, titleOf, youtubeId } from '../lib/marketing/results.mjs';
import { alanActions, contentDecision, decisionIndex, isPublished, openDecisions, outlookDue, releaseBlockers, releaseSplit } from '../lib/marketing/decision-state.mjs';
import { contentView } from '../lib/marketing/delivery-content.mjs';
import { bookingsFor, eventFromKey, eventsBySubject, linkedEvents, onePerPage } from '../lib/marketing/results-bookings.mjs';
import { campaignSheets } from '../lib/strategy-campaigns.mjs';

const NOW = Date.parse('2026-11-08T21:00:00Z');

function browser(files, extra = {}) {
  const win = { ...extra };
  const el = () => ({ appendChild() {}, set textContent(v) {}, style: {} });
  const document = { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], createElement: el, head: { appendChild() {}, insertAdjacentHTML() {} }, addEventListener() {} };
  const c = vm.createContext({ window: win, document, Intl, Date, Number, String, Map, Set, JSON, Math, Promise, Array, Object, console, setTimeout, clearTimeout, MutationObserver: class { observe() {} }, localStorage: { getItem: () => null } });
  for (const f of files) vm.runInContext(fs.readFileSync(new URL(`../lib/${f}`, import.meta.url), 'utf8'), c);
  return win;
}
const strip = (h) => String(h).replace(/<[^>]+>/g, '');

/* ---------- results: grouping and evidence ---------- */

test('results: FB + IG + Story of one step are ONE row; LinkedIn of another step is its own row', () => {
  const posts = [{ channel: 'facebook', post_id: 'f1', posted_at: '2026-11-08T16:34:33Z', title: 'A few days with your camera', reach: 22, likes: 1, comments: 1, source: 'api' }];
  const evidenced = {
    replaced: new Set(['instagram|i1']),
    rows: [
      { channel: 'instagram', post_id: 'i1', posted_at: '2026-11-08T16:33:11Z', title: 'A few days with your camera', reach: 41, likes: 6, comments: 0, step_key: 'step|2026-11-02|Facebook + Instagram|2026-11-06', step_title: 'Post: "Last 2 places" for Norfolk 20–22 Nov', placement: 'feed', source: 'api', evidence: 'published' },
      { channel: 'instagram', post_id: 'evidence:x:story', posted_at: '2026-11-08T16:53:04Z', title: 'step', reach: null, likes: null, comments: null, step_key: 'step|2026-11-02|Facebook + Instagram|2026-11-06', step_title: 'Post: "Last 2 places" for Norfolk 20–22 Nov', placement: 'story', source: 'evidence', evidence: 'Story posted' },
      { channel: 'linkedin', post_id: 'evidence:y:feed', posted_at: '2026-11-08T16:22:20Z', title: 'step', reach: null, likes: null, comments: null, step_key: 'step|2026-11-02|LinkedIn|2026-11-04', step_title: 'Post: Lightroom course starts Thu 12 Nov', placement: 'feed', source: 'evidence', evidence: 'Published and verified on LinkedIn' }
    ]
  };
  const rows = postRows(posts, evidenced);
  assert.equal(rows.length, 2);
  const norfolk = rows.find((r) => r.step_keys.includes('step|2026-11-02|Facebook + Instagram|2026-11-06'));
  assert.deepEqual(norfolk.channels.map((c) => c.ch), ['facebook', 'instagram', 'story'], 'FB matched by same day + first line joins the IG step row');
  assert.equal(norfolk.what, 'Last 2 places for Norfolk 20–22…');
  const li = rows.find((r) => r.channels[0].ch === 'linkedin');
  assert.equal(li.channels[0].reach, null, 'LinkedIn before GPT\'s entry: unknown, not 0');
});

test('results: one row per actual send, keyed by provider id (draft id, or same time + size); plan title kept as detail', () => {
  const recs = [
    { campaign_key: 'theme|norfolk-workshops-8nov', title: 'Norfolk, Macro and something to watch', stage: 'sent', scheduled_for: '2026-11-08T17:00:00Z', actual_sends: 311, schedule_evidence: 'operator_verified', sqs_draft_id: 'p1' },
    { campaign_key: 'theme|creative-next-step-8nov', title: 'Your next photography step', stage: 'sent', scheduled_for: '2026-11-08T17:00:00Z', actual_sends: 231, schedule_evidence: 'operator_verified' }
  ];
  const sqs = [
    { email_id: 'p1', subject: 'Norfolk, 20–22 November — last 2 places, £150 off', sent_at: '2026-11-08T17:00:13Z', delivered: 311, opened: 113, clicked: 9, events_collected_at: '2026-11-09T06:00:00Z' },
    { email_id: 'p2', subject: 'A fresh photography idea — Macro', sent_at: '2026-11-08T17:00:13Z', delivered: 231, opened: 72, clicked: 3 }
  ];
  const rows = emailRows(recs, sqs, NOW);
  assert.equal(rows.length, 2, 'two sends, two rows (no stale plan rows)');
  const n = rows.find((r) => r.sent_to === 311);
  assert.deepEqual([n.provider_id, n.what, n.plan, n.opens_state, n.opens_at], ['p1', 'Norfolk, 20–22 November — last 2…', 'Norfolk, Macro and something to watch', 'collected', '2026-11-09T06:00:00Z']);
  assert.equal(rows.find((r) => r.sent_to === 231).provider_id, 'p2', 'matched by the same send time and recipient count');
});

test('results: emails only with provider evidence; uncollected opens are null + "collecting", collected 0 stays 0', () => {
  const recs = [
    { campaign_key: 'theme|norfolk-workshops-8nov', title: 'Norfolk, Macro and something to watch', stage: 'sent', sent_on: '2026-11-08', scheduled_for: '2026-11-08T17:00:00Z', actual_sends: 311, schedule_evidence: 'operator_verified' },
    { campaign_key: 'event|lr30', title: 'Lightroom', stage: 'measured', sent_on: '2026-11-08', sqs_email_id: 'e1', actual_sends: 39 },
    { campaign_key: 'email|2026-11-02', title: 'Weekly email', stage: 'sent', sent_on: '2026-11-08' }
  ];
  const sqs = [
    { email_id: 'e1', subject: 'Lightroom starts Thursday — save 30% when you book today', sent_at: '2026-11-08T09:55:31Z', delivered: 39, opened: 7, clicked: 0, mailing_list_names: ['LR30 list'] },
    { email_id: 'e2', subject: 'Autumn in the Peak District', sent_at: '2026-10-22T17:38:46Z', delivered: 1098, opened: 288, clicked: 12 }
  ];
  const rows = emailRows(recs, sqs, NOW);
  assert.equal(rows.length, 3, 'record without evidence (marked sent only) is not a result; unlinked collected report is');
  const norfolk = rows.find((r) => r.campaign_key === 'theme|norfolk-workshops-8nov');
  assert.equal(norfolk.sent_to, 311);
  assert.equal(norfolk.opened, null);
  assert.equal(norfolk.opens_state, 'collecting');
  assert.equal(norfolk.sent_at, '2026-11-08T17:00:00Z', 'provider send time 17:00');
  const lr = rows.find((r) => r.campaign_key === 'event|lr30');
  assert.deepEqual([lr.sent_to, lr.opened, lr.clicked, lr.opens_state], [39, 7, 0, 'collected']);
  assert.deepEqual(lr.audience.lists, ['LR30 list']);
  assert.ok(!JSON.stringify(rows).includes('@'), 'no addresses in rows');
});

test('results: shortWhat keeps at most six words', () => {
  assert.equal(shortWhat('Post: "Last 3 places" for Lightroom course starts Thu'), 'Last 3 places for Lightroom course…');
  assert.equal(shortWhat('Lightroom course starts Thu'), 'Lightroom course starts Thu');
});

test('results cells: unknown is never 0 (collecting / awaiting manual entry / —); sent rows never say "tomorrow"', () => {
  const C = browser(['marketing-results.js']).mkResultsCells;
  const email = { kind: 'email', sent_to: 311, opened: null, clicked: null, opens_state: 'collecting', channels: [{ ch: 'email' }] };
  assert.equal(strip(C.openedCell(email)), 'collecting');
  assert.equal(strip(C.clickedCell(email)), 'collecting');
  assert.match(strip(C.openedCell({ kind: 'email', sent_to: 311, opened: 113, opens_state: 'collected', opens_at: '2026-11-09T06:00:00Z' })), /^113 \(36%\)collected 9 Nov$/);
  assert.equal(strip(C.reactCell(email)), '—');
  const lr = { kind: 'email', sent_to: 39, opened: 7, clicked: 0, opens_state: 'collected', channels: [{ ch: 'email' }] };
  assert.equal(strip(C.openedCell(lr)), '7 (18%)');
  assert.equal(strip(C.clickedCell(lr)), '0', 'a collected 0 is a real 0');
  const post = { kind: 'social', channels: [{ ch: 'facebook', reach: 22, likes: 1, comments: 1 }, { ch: 'instagram', reach: null, likes: null, comments: null }, { ch: 'story', reach: null }] };
  assert.equal(strip(C.reachCell(post)), '22 · collecting');
  assert.equal(strip(C.reactCell(post)), '1·1 · collecting');
  assert.equal(strip(C.openedCell(post)), '—');
  const li = { kind: 'social', channels: [{ ch: 'linkedin', reach: null, likes: null, comments: null }] };
  assert.equal(strip(C.reachCell(li)), 'awaiting manual entry');
  assert.equal(strip(C.reactCell(li)), 'awaiting manual entry');
});

/* ---------- correction 1: bookings after, titles ---------- */

const NORFOLK = eventFromKey('2026-11-20|/photographic-workshops-near-me/norfolk-photography-workshop', 'Norfolk Photography Workshop | Cromer to Hunstanton', 'Norfolk');
const LR = eventFromKey('2026-11-12|/beginners-photography-lessons/lightroom-photo-editing-classes-wk1-kdh5k', 'Lightroom Classic Photo Editing Classes - Week 1 of 3 -12-11', 'Lightroom course');
const MACRO = eventFromKey('2026-11-28|/photographic-workshops-near-me/abstract-macro', 'Abstract and Macro Photography', 'Abstract & Macro');
const LAKES = eventFromKey('2027-01-22|/photo-workshops-uk/lake-district', 'Lake District Photography Workshop', 'Lake District');

test('bookings after: linked event with nothing booked = 0 / £0 (not "—"); no linked event = null; booked after the send counted', () => {
  const sheets = campaignSheets(
    [{ txn_date: '2026-10-01', category_order: 2, amount: 345, client_name: 'A' }, { txn_date: '2026-11-09', category_order: 2, amount: 345, client_name: 'B' }],
    [], [{ event_start: '2026-11-20', theme_location: 'Norfolk', client_name: 'A' }, { event_start: '2026-11-20', theme_location: 'Norfolk', client_name: 'B' }]
  );
  const row = { kind: 'email', sent_at: '2026-11-08T17:00:00Z' };
  assert.deepEqual(bookingsFor(row, [{ ev: NORFOLK, basis: 'campaign record' }], sheets).after, { bookings: 1, revenue: 345 }, 'only the booking on/after the send day');
  assert.deepEqual(bookingsFor(row, [{ ev: LR, basis: 'campaign record' }], campaignSheets([], [], [])).after, { bookings: 0, revenue: 0 });
  assert.equal(bookingsFor(row, [], sheets), null);
  const C = browser(['marketing-results.js']).mkResultsCells;
  assert.equal(strip(C.bookCells({ bookings: { after: { bookings: 0, revenue: 0 }, events: [] } })), '0£0');
  assert.equal(strip(C.bookCells({ bookings: null })), '——');
});

test('promoted events: record key, the post\'s featured event, or subject words for a theme email (never "District" alone)', () => {
  const catalog = onePerPage([NORFOLK, LR, MACRO, LAKES, eventFromKey('2026-11-13|https://www.alanranger.com/photographic-workshops-near-me/norfolk-photography-workshop', 'https://www.alanranger.com/x', 'Norfolk: offer ends Saturday'), eventFromKey('2026-11-20|/photo-workshops-uk/landscape-photography-workshop-norfolk', 'Norfolk: offer ends Saturday', 'Norfolk: offer ends Saturday')]);
  assert.equal(catalog.filter((e) => /norfolk/.test(e.url)).length, 1, 'one Norfolk event: same page / same date + name merged');
  const ctx = { catalog, featured: new Map([['step|fb', [{ event_key: NORFOLK.event_key, title: NORFOLK.title, name: 'Norfolk' }]]]) };
  const titles = (r) => linkedEvents(r, ctx).map((x) => x.ev.title);
  assert.deepEqual(titles({ kind: 'email', sent_at: '2026-11-08T17:00:00Z', step_keys: [], event_keys: [], copy: 'Norfolk, Macro and something to watch' }), ['Norfolk Photography Workshop | Cromer to Hunstanton', 'Abstract and Macro Photography']);
  assert.deepEqual(titles({ kind: 'email', sent_at: '2026-11-08T09:55:00Z', step_keys: [], event_keys: [LR.event_key], event_title: LR.title, copy: 'x' }), [LR.title]);
  assert.deepEqual(titles({ kind: 'social', sent_at: '2026-11-08T16:53:00Z', step_keys: ['step|fb'] }), [NORFOLK.title]);
  assert.deepEqual(eventsBySubject('Autumn in the Peak District', catalog, '2026-10-22'), [], '"District" alone never links the Lake District');
});

test('Results titles: never a URL (linked video title, else first text line)', () => {
  const yt = new Map([['sWIDyUVp260', 'How to Find Your Photography Style']]);
  assert.equal(youtubeId('https://youtu.be/sWIDyUVp260'), 'sWIDyUVp260');
  assert.equal(titleOf({ title: 'https://youtu.be/sWIDyUVp260' }, yt), 'How to Find Your Photography Style');
  assert.equal(titleOf({ title: 'https://youtu.be/sWIDyUVp260' }), 'YouTube video');
  assert.equal(titleOf({ title: 'https://example.com/a\nA walk in the woods https://x.y' }), 'A walk in the woods');
  assert.equal(titleOf({ title: '' }), 'Post (no caption)');
  const rows = postRows([{ channel: 'facebook', post_id: 'f9', posted_at: '2026-11-02T13:31:45Z', title: 'https://youtu.be/sWIDyUVp260', reach: 37, source: 'api' }], { replaced: new Set(), rows: [] }, yt);
  assert.ok(!/https?:/.test(rows[0].what) && !/https?:/.test(rows[0].title));
});

/* ---------- shared decision state (decisions close everywhere) ---------- */

const TODAY = '2026-11-09';
const placement = (step, extra = {}) => ({ step_key: step, placement: 'linkedin_feed', stage: 'prepare', planned_at: '2026-11-10T08:30:00Z', public_caption: 'Three days on the coast.', link_url: 'https://www.alanranger.com/x', assets: { linkedin: { storage_path: 'a.png' } }, ...extra });

test('decision state: release approval only when caption + rendered asset + link are ready; else GPT production queue; published never asked', () => {
  const steps = new Map([['ready', { title: 'Norfolk: offer ends Saturday' }], ['macro', { title: 'What focus bracketing actually helps with' }], ['pub', { title: 'Norfolk coastal workshop' }]]);
  const pls = [
    placement('ready'),
    placement('macro', { placement: 'facebook_feed', assets: {} }),
    placement('pub', { planned_at: '2026-11-09T08:30:00Z', stage: 'live_check', provider_id: 'urn:li:activity:1', provider_url: 'https://www.linkedin.com/feed/update/urn:li:activity:1/' }),
    placement('later', { planned_at: '2026-11-20T08:30:00Z' })
  ];
  const r = releaseSplit(pls, steps, TODAY);
  assert.deepEqual(r.ready.map((x) => x.step_key), ['ready']);
  assert.deepEqual(r.production.map((x) => [x.step_key, x.blockers.join()]), [['macro', 'rendered asset']], 'Macro without its rendered asset goes to GPT, not to Alan');
  assert.ok(isPublished(pls[2]));
  assert.deepEqual(releaseBlockers(placement('x', { public_caption: 'Use the AR-social-v1 LinkedIn feed master. App plan only.' })), ['internal text in the caption']);
});

test('decision state: recorded decisions close (plan approved, kept blocked, deferred note); owners other than Alan never listed', () => {
  const idx = decisionIndex([
    { kind: 'plan_approved', ref_key: 'gpt-8w-2026-11', decided_at: '2026-11-09T09:02:39Z', decided_by: 'Alan (GPT chat)' },
    { kind: 'keep_blocked', ref_key: 'h1' }, { kind: 'keep_blocked', ref_key: 'h2' },
    { kind: 'deferred', ref_key: 'step|2026-11-09|Outlook personal notes|2026-11-09' }
  ]);
  const steps = new Map([['step|2026-11-09|Outlook personal notes|2026-11-09', { key: 'step|2026-11-09|Outlook personal notes|2026-11-09', channel: 'Outlook personal notes', day: TODAY, title: 'Hay Woods', done: false }],
    ['step|2026-11-10|Outlook personal notes|2026-11-10', { key: 'step|2026-11-10|Outlook personal notes|2026-11-10', channel: 'Outlook personal notes', day: '2026-11-10', title: 'Lake District note', done: false }]]);
  const actions = alanActions([
    { action_key: 'a-alan', label: 'Alan task', due_week_start: '2026-11-09', is_ticked: false },
    { action_key: 'a-gpt', label: 'GPT task', due_week_start: '2026-11-09', is_ticked: false },
    { action_key: 'a-wait', label: 'Waiting task', due_week_start: '2026-11-09', is_ticked: false, status: 'waiting' }
  ], [{ ref_type: 'action', ref_key: 'a-alan', initiative_key: 'i1' }, { ref_type: 'action', ref_key: 'a-gpt', initiative_key: 'i2' }], new Map([['i1', { owner: 'Alan' }], ['i2', { owner: 'GPT' }]]), TODAY);
  const open = openDecisions({ today: TODAY, planApproved: idx.planApproved, drafts: 36, release: [], outlook: outlookDue(steps, TODAY, idx.deferred), blockedOpen: 0, actions, verified: [] });
  const text = open.map((o) => `${o.type}: ${o.what}`).join('\n');
  assert.ok(!/plan/.test(open.map((o) => o.type).join()), 'overall plan approved: never asked again');
  assert.ok(!/Hay Woods/.test(text), 'deferred note is gone');
  assert.match(text, /outlook_note: Lake District note/);
  assert.match(text, /quarter_action: Alan task/);
  assert.ok(!/GPT task|Waiting task/.test(text));
  assert.ok(!/blocked/.test(text), 'kept-blocked contacts: no review row');
  assert.equal(openDecisions({ today: TODAY, planApproved: null, drafts: 3, release: [], outlook: [], blockedOpen: 2, actions: [], verified: [] }).length, 2, 'without the records: plan + blocked are open');
});

test('outlookDue: 2 working days before due, ready shows early, overdue stays until done', () => {
  const hay = { key: 'hay', channel: 'Outlook personal notes', day: '2026-12-14', done: false };
  const far = { key: 'far', channel: 'Outlook personal notes', day: '2026-12-21', done: false };
  const readyFar = { key: 'rdy', channel: 'Outlook personal notes', day: '2026-12-21', done: false, brief: 'APPROVED / READY — Alan approved' };
  const overdue = { key: 'late', channel: 'Outlook personal notes', day: '2026-12-08', done: false };
  const done = { key: 'done', channel: 'Outlook personal notes', day: '2026-12-14', done: true, brief: 'APPROVED / READY' };
  const keys = (today, deferred = new Set()) => outlookDue(new Map([['hay', hay], ['far', far], ['rdy', readyFar], ['late', overdue], ['done', done]]), today, deferred).map((s) => s.key).sort();
  assert.deepEqual(keys('2026-12-11'), ['hay', 'late', 'rdy'], 'Friday: Monday due is within 2 working days');
  assert.deepEqual(keys('2026-12-10'), ['hay', 'late', 'rdy'], 'Thursday: two working days before Monday');
  assert.deepEqual(keys('2026-12-09'), ['late', 'rdy'], 'Wednesday: Monday due hidden unless ready');
  assert.deepEqual(keys('2026-12-11', new Set(['hay'])), ['late', 'rdy']);
});

test('Waiting on you renders exactly the shared open list (same count as Strategy); buttons reuse existing paths', () => {
  const win = browser(['marketing-waiting.js'], { mkScheduleModel: { build: () => ({ items: [{ id: 'linkedin|r', step_key: 'r', state: 'pl', day: '2026-11-10', short: 'Norfolk: offer ends' }], needs: [] }) }, mkDeliveryItems: () => [] });
  const dec = { open: [
    { type: 'release_approval', step_key: 'r', due: '2026-11-10', what: 'Approve caption & artwork: Norfolk: offer ends Saturday', channel: 'linkedin', why: 'Caption, artwork and link ready · GPT posts after you approve' },
    { type: 'quarter_action', due: '2026-11-02', late: true, what: 'Alan task', channel: 'none', why: 'Late · quarter action' }
  ], count: 2 };
  const { rows, moved } = win.mkWaitingRows(dec, { items: [{ id: 'linkedin|r', step_key: 'r', state: 'pl', short: 'Norfolk: offer ends' }] });
  assert.equal(rows.length, dec.count);
  assert.match(rows[0].btn, /data-mkw-review="r"/);
  assert.match(rows[0].btn, />Review</);
  assert.match(rows[1].due, /late/);
  assert.deepEqual([...moved], ['linkedin|r'], 'listed item hidden from the schedule cards');
});

test('Results: a placement GPT recorded as published is a post row (joined to its collected post by permalink)', () => {
  const evidenced = { rows: [], replaced: new Set() };
  const pl = [{ step_key: 'gpt-event-2026-11-09-norfolk-li', placement: 'linkedin_feed', provider_id: 'urn:li:activity:7525483905408335872', provider_url: 'https://www.linkedin.com/feed/update/urn:li:activity:7525483905408335872/', actual_at: '2026-11-09T09:06:19Z', public_caption: 'Three days on the North Norfolk coast…' }];
  const out = placementRows(pl, [], evidenced, [{ step_key: 'gpt-event-2026-11-09-norfolk-li', step: 'Norfolk coastal workshop · 20–22 November' }]);
  assert.equal(out.length, 1);
  assert.deepEqual([out[0].channel, out[0].placement, out[0].step_title, out[0].posted_at], ['linkedin', 'feed', 'Norfolk coastal workshop · 20–22 November', '2026-11-09T09:06:19Z']);
  const collected = [{ channel: 'linkedin', post_id: 'li1', permalink: 'https://www.linkedin.com/feed/update/urn:li:activity:7525483905408335872', posted_at: '2026-11-09T09:06:00Z', title: 'x', reach: 120 }];
  const joined = placementRows(pl, collected, { rows: [], replaced: new Set() }, []);
  assert.equal(joined[0].reach, 120, 'collected figures used when the permalink matches');
});

test('Zoom: the page_post id joins the bare Facebook placement, one row, failure kept as history', () => {
  const pl = [{ step_key: 'alan-121-2026-12-02-zoom-ig', placement: 'facebook_feed', provider_id: '1742253950791851', planned_at: '2026-12-02T18:30:00Z', actual_at: '2026-12-03T09:24:00Z', public_caption: 'Want more from the camera you already own?', evidence: [{ note: 'FAILED then published' }] }];
  const posts = [{ channel: 'facebook', post_id: '123643047672628_1742253950791851', posted_at: '2026-12-03T09:24:22Z', title: 'Want more from the camera you already own?', reach: 10, views: 13, clicks: 0, source: 'api', collected_at: '2026-12-03T12:36:00Z' }];
  const evidenced = { rows: [], replaced: new Set() };
  const placed = placementRows(pl, posts, evidenced, []);
  assert.equal(placed[0].reach, 10);
  assert.equal(placed[0].clicks, 0);
  assert.equal(placed[0].fail_note, 'failed 2 Dec 18:30, recovered 3 Dec 09:24');
  const rows = postRows(posts, { rows: placed, replaced: evidenced.replaced });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].channels.filter((c) => c.ch === 'facebook').length, 1);
  assert.equal(rows[0].status.code, 'published');
});

test('one Facebook chip per step: the chip with figures wins, the story stays its own chip', () => {
  const evidenced = { replaced: new Set(), rows: [
    { channel: 'facebook', post_id: 'placement:bf', posted_at: '2026-11-27T18:30:00Z', title: 'Black Friday', reach: null, step_key: 'gpt-8w-social-2026-11-27-fbig', placement: 'feed', source: 'evidence' },
    { channel: 'facebook', post_id: '123_1735987561418490', posted_at: '2026-11-27T18:30:00Z', title: 'Black Friday', reach: 40, views: 50, step_key: 'gpt-8w-social-2026-11-27-fbig', placement: 'feed', source: 'api' },
    { channel: 'instagram', post_id: 'story1', posted_at: '2026-11-27T18:31:00Z', title: 'Black Friday', reach: 16, views: 22, media_type: 'STORY', step_key: 'gpt-8w-social-2026-11-27-fbig', placement: 'story', source: 'api' }
  ] };
  const row = postRows([], evidenced)[0];
  const fb = row.channels.filter((c) => c.ch === 'facebook');
  assert.equal(fb.length, 1);
  assert.equal(fb[0].reach, 40);
  assert.equal(row.channels.filter((c) => c.ch === 'story').length, 1);
});

test('RPS LinkedIn entry attaches by the share id on the placement', () => {
  const pl = [{ step_key: 'alan-121-2026-12-02-rps-li', placement: 'linkedin_feed', provider_id: 'urn:li:share:7526419781638430720', actual_at: '2026-12-02T10:00:00Z', public_caption: '', assets: { editorial: { topic: 'RPS mentoring' } }, evidence: [] }];
  const posts = [{ channel: 'linkedin', post_id: 'li:7526419781638430720', posted_at: '2026-12-02T10:00:00Z', title: 'RPS', reach: 15, source: 'gpt', collected_at: '2026-12-03T09:00:00Z', entered_by: 'GPT' }];
  const joined = placementRows(pl, posts, { rows: [], replaced: new Set() }, []);
  assert.equal(joined[0].reach, 15);
  assert.equal(joined[0].collected_at, '2026-12-03T09:00:00Z');
  assert.equal(joined[0].entered_by, 'GPT');
  assert.equal(joined[0].topic, 'RPS mentoring');
});


/* ---------- shared delivery status vocabulary (Results + Waiting) ---------- */

test('Results status: Sent only from the collected Sent report (time + link), a scheduled record joins it by provider id; posts Published + link', () => {
  const sqs = [{ email_id: '6af07a9b21498276ab252ccb', subject: 'Something to inspire your next photograph', sent_at: '2026-11-09T10:00:17Z', delivered: 110, opened: 0, events_collected_at: null }];
  const recs = [
    { campaign_key: 'theme|return-to-photography-9nov', title: 'Something to inspire your next photograph', stage: 'scheduled', scheduled_for: '2026-11-09T10:00:00Z', schedule_evidence: 'operator_verified', sqs_draft_id: '6af07a9b21498276ab252ccb' },
    { campaign_key: 'theme|later', title: 'Later email', stage: 'scheduled', scheduled_for: '2026-11-12T09:30:00Z', schedule_evidence: 'operator_verified', sqs_draft_id: 'zzz' }
  ];
  const rows = emailRows(recs, sqs, NOW);
  assert.equal(rows.length, 1, 'one row per actual send; a scheduled record without a Sent report is not a result');
  const s = rows[0].status;
  assert.deepEqual([s.code, s.label, s.icon, s.tone, s.when], ['sent', 'Sent', '✅', 'green', 'Sent Mon 9 Nov 10:00am']);
  assert.match(s.link, /composer\/6af07a9b21498276ab252ccb$/);
  assert.equal(rows[0].campaign_key, 'theme|return-to-photography-9nov');
  assert.equal(rows[0].opens_state, 'collecting', 'opens 0 before the events are read: unknown, not 0');
  const chk = emailStatusOf(null, { scheduled_for: '2026-11-08T17:00:00Z' });
  assert.deepEqual([chk.code, chk.label], ['checking', 'Checking delivery'], 'time passing never marks sent');
  const p = postStatusOf([{ source: 'evidence', provider_url: 'https://www.linkedin.com/feed/update/urn:li:activity:1/', evidence: 'published (provider id recorded)' }], '2026-11-09T09:06:19Z');
  assert.deepEqual([p.code, p.label, p.when, p.link], ['published', 'Published', 'Published Mon 9 Nov 9:06am', 'https://www.linkedin.com/feed/update/urn:li:activity:1/']);
});

test('Results status cell: the status board wins by provider id; word + icon + colour, then the time', () => {
  const win = browser(['marketing-results.js'], { mkScheduleList: { badge: (s) => `<b class="badge">${s.icon}${s.label}</b>` } });
  const C = win.mkResultsCells;
  const row = { kind: 'email', provider_id: 'p1', step_keys: [], sent_at: '2026-11-09T10:00:17Z', status: { code: 'checking', label: 'Checking delivery', icon: '…', tone: 'neutral', when: 'Due Mon 9 Nov 10:00am' } };
  assert.equal(strip(C.statusCell(row)), '…Checking deliveryMon 9 Nov 10:00am');
  assert.match(C.statusCell({ ...row, status: { code: 'sent', label: 'Sent', icon: '✅', tone: 'green', when: 'Sent Mon 9 Nov 10:00am', link: 'https://x/composer/p1' } }), /✅Sent<\/b> <a href="https:\/\/x\/composer\/p1"/);
});

test('Waiting on you: "⚠ Needs approval" only where the status board marks the same item needs_approval', () => {
  const win = browser(['marketing-waiting.js'], { mkScheduleModel: { build: () => ({ items: [], needs: [] }) }, mkDeliveryItems: () => [], mkScheduleList: { badge: (s) => `[${s.icon} ${s.label}]` } });
  const dec = { open: [
    { type: 'release_approval', key: 'release|r', step_key: 'r', due: '2026-11-10', what: 'Approve caption & artwork: X', channel: 'linkedin', why: 'ready' },
    { type: 'release_approval', key: 'release|q', step_key: 'q', due: '2026-11-10', what: 'Approve caption & artwork: Y', channel: 'fbig', why: 'ready' },
    { type: 'blocked_review', key: 'blocked', what: 'Review 1 blocked contact', channel: 'none', why: 'Your decision' }
  ], count: 3 };
  const board = { placements: [{ step_key: 'r', status: { code: 'needs_approval', label: 'Needs approval', icon: '⚠', tone: 'amber' } }, { step_key: 'q', status: { code: 'in_preparation', label: 'In preparation', icon: '📄', tone: 'grey' } }], tasks: [], emails: [] };
  const { rows } = win.mkWaitingRows(dec, { items: [] }, board);
  assert.deepEqual(rows.map((r) => r.chip), ['[⚠ Needs approval]', '', ''], 'chip only when the board agrees; decisions without a delivery get none');
});

/* ---------- YouTube Shorts (content records) in the shared decision state ---------- */

const short = (key, state) => ({ asset_key: `video|short|${key}`, format: 'short_video', title: `Short ${key}`, url: `https://youtube.com/shorts/${key.padEnd(11, 'x').slice(0, 11)}`, uses: [{ use_key: 'youtube', channel: 'youtube', planned_at: '2026-11-08T12:00:00Z' }], provider_state: { read_at: '2026-11-09T11:00:00Z', ...state } });

test('YouTube Shorts: only a real restriction (rejection / failed upload / region block) becomes one Waiting row; today none', () => {
  const NOW = Date.parse('2026-11-09T12:00:00Z');
  const today = contentView([short('pub1', { privacy: 'public', public_at: '2026-11-08T12:00:00Z' }), short('age1', { privacy: 'public', age_restricted: true }), short('priv1', { privacy: 'private' })], new Map(), { now: NOW }).content;
  const none = openDecisions({ today: '2026-11-09', planApproved: { decided_at: 'x' }, drafts: 0, release: [], outlook: [], blockedOpen: 0, actions: [], verified: [], content: today.filter((c) => c.needs_alan) });
  assert.equal(none.length, 0, 'public, age-limited or still private Shorts never ask Alan');
  const blocked = contentView([short('blk1', { privacy: 'public', region_blocked: ['DE', 'FR', 'US'] }), short('rej1', { privacy: 'private', rejection_reason: 'copyright' })], new Map(), { now: NOW }).content.filter((c) => c.needs_alan);
  const rows = openDecisions({ today: '2026-11-09', planApproved: { decided_at: 'x' }, drafts: 0, release: [], outlook: [], blockedOpen: 0, actions: [], verified: [], content: blocked });
  assert.deepEqual(rows.map((r) => [r.type, r.what, r.why, r.channel]), [
    ['content_restriction', 'YouTube Short restricted: Short blk1', 'blocked in 3 countries', 'youtube'],
    ['content_restriction', 'YouTube Short restricted: Short rej1', 'rejected by YouTube (copyright)', 'youtube']
  ]);
  assert.equal(contentDecision(blocked[0]).url, blocked[0].url);
});

test('Waiting: a restricted Short row has one "Open" button (per-video view hook, else the YouTube link)', () => {
  const win = browser(['marketing-waiting.js'], { mkScheduleModel: { build: () => ({ items: [], needs: [] }) }, mkDeliveryItems: () => [] });
  const dec = { open: [{ type: 'content_restriction', key: 'content|video|short|blk1', asset_key: 'video|short|blk1', url: 'https://youtube.com/shorts/blk1xxxxxxx', due: '2026-11-08', what: 'YouTube Short restricted: Short blk1', channel: 'youtube', why: 'blocked in 3 countries' }], count: 1 };
  const board = { content: [{ asset_key: 'video|short|blk1', status: { code: 'needs_attention', label: 'Needs attention', icon: '⚠', tone: 'amber' } }] };
  const { rows } = win.mkWaitingRows(dec, { items: [] }, board);
  assert.equal(rows.length, 1);
  assert.match(rows[0].btn, /data-mkw-video="video\|short\|blk1"/);
  assert.match(rows[0].btn, /data-mkw-url="https:\/\/youtube\.com\/shorts\/blk1xxxxxxx"/);
  assert.match(rows[0].btn, />Open</);
  assert.match(rows[0].chip, /Needs attention/);
});

/* ---------- live audit (g): frequency double count, blocked labelling ---------- */

test('frequency: a Sent report already counted from its snapshot (same provider id) is not counted again', async () => {
  const F = await import('../lib/marketing/frequency.mjs');
  const live = [{ campaign_key: 'theme|return-9nov', sqs_email_id: null, sqs_draft_id: 'p9' }, { campaign_key: 'theme|gifts-12nov', sqs_draft_id: 'p12' }];
  const ids = F.knownIdsOf(live);
  assert.equal(F.notCounted({ email_id: 'p9', campaign_key: null }, new Set(['theme|return-9nov']), ids), false, 'the 9 Nov Sent report is the snapshot campaign itself');
  assert.equal(F.notCounted({ email_id: 'other', campaign_key: null }, new Set(), ids), true);
  const people = Array.from({ length: 109 }, (_, i) => `p${i}@x`);
  const emails = [{ key: 'theme|return-9nov', day: '2026-11-09', people, owners: 0, exception: false }, { key: 'theme|gifts-12nov', day: '2026-11-12', people, owners: 0, exception: false }];
  const w = F.windowStats({ emails }, '2026-11-09', '2026-11-15');
  assert.deepEqual([w.by_count[2], w.by_count[3], w.unapproved_over], [109, 0, 0], 'two emails each, not three');
  const dup = F.windowStats({ emails: [...emails, { key: 'sqs:p9', day: '2026-11-09', people, owners: 0, exception: false }] }, '2026-11-09', '2026-11-15');
  assert.equal(dup.unapproved_over, 109, 'the old double count produced the false "109 people get 3"');
});

test('decision state: only people a third email reaches WITHOUT an approved exception are a decision (exact count); blocked label 3 / 2 / 1', () => {
  const base = { today: '2026-11-09', planApproved: { decided_at: 'x' }, drafts: 0, release: [], outlook: [], blockedOpen: 0, actions: [], verified: [] };
  assert.equal(openDecisions({ ...base, frequency: { from: '2026-11-06', to: '2026-11-12', approved_over: 39, unapproved_over: 0 } }).length, 0, 'all covered by the approval: not re-asked');
  const rows = openDecisions({ ...base, frequency: { from: '2026-11-16', to: '2026-11-22', approved_over: 4, unapproved_over: 12 } });
  assert.deepEqual(rows.map((r) => [r.type, r.what, r.why]), [['frequency', '12 people get 3+ emails in 7 days (Mon 16 Nov – Sun 22 Nov) without an approved exception', 'Not covered by an approved exception (4 more are covered) · approve or move one']]);
  const b = openDecisions({ ...base, blockedOpen: 1, blocked: { total: 3, decided: 2, open: 1 } });
  assert.deepEqual(b.map((r) => [r.what, r.why]), [['Review 1 new blocked contact showing as subscribed again', '3 total · 2 decided (keep blocked) · 1 new']]);
  assert.equal(openDecisions({ ...base, blockedOpen: 0, blocked: { total: 2, decided: 2, open: 0 } }).length, 0, 'the 2 kept blocked are never reopened');
});
