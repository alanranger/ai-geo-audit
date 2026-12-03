/**
 * Collect now is the dashboard button (data-mksoc="collect" in lib/marketing-social-tiles.js).
 * A successful collect tells Results to reload. A failed collect does not.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function page(fetch) {
  const listeners = [];
  const body = { appendChild() {} };
  const document = {
    readyState: 'complete', body,
    addEventListener(type, fn) { listeners.push({ type, fn }); },
    dispatchEvent(ev) { for (const l of listeners) if (l.type === ev.type) l.fn(ev); },
    getElementById() { return null; }, querySelector() { return null; }, querySelectorAll() { return []; },
    createElement() { return { innerHTML: '', appendChild() {}, insertAdjacentHTML() {}, remove() {} }; },
    head: { appendChild() {}, insertAdjacentHTML() {} }
  };
  const window = { location: { search: '', pathname: '/', hash: '' }, history: { replaceState() {} }, getAdminKey: () => 'test-key', confirm: () => false };
  const ctx = vm.createContext({
    window, document, fetch, Intl, Date, Number, String, Map, Set, JSON, Math, Promise, Array, Object, console,
    setTimeout, clearTimeout, setInterval, clearInterval, CustomEvent, URLSearchParams,
    MutationObserver: class { observe() {} }
  });
  for (const f of ['marketing-results.js', 'marketing-social-tiles.js']) vm.runInContext(fs.readFileSync(new URL(`../lib/${f}`, import.meta.url), 'utf8'), ctx);
  return { window, document };
}

const json = (body) => ({ ok: true, json: async () => body });

test('the Collect now button reloads Results, and the column is named post clicks', async () => {
  const fetches = [];
  const { window, document } = page(async (url) => {
    fetches.push(String(url));
    if (String(url).includes('action=steps')) return json({ steps: [{ id: 'facebook_posts', label: 'Facebook posts' }] });
    return json({ ok: true, rows: [] });
  });
  const host = { isConnected: true, innerHTML: '' };
  window.mkMountResults(host);
  await new Promise((r) => setTimeout(r, 30));
  assert.match(host.innerHTML, />post clicks</);
  assert.match(host.innerHTML, /every click on the post, not only the link/);
  const before = fetches.filter((u) => u.includes('marketing-results')).length;
  const btn = { dataset: { mksoc: 'collect' }, closest(sel) { return sel === '[data-mksoc]' ? this : null; } };
  document.dispatchEvent({ type: 'click', target: btn });
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(before >= 1);
  assert.ok(fetches.filter((u) => u.includes('marketing-results')).length > before);
  assert.ok(fetches.some((u) => u.includes('action=steps')));
});

test('a failed Collect now does not reload Results', async () => {
  const fetches = [];
  const { window, document } = page(async (url) => {
    fetches.push(String(url));
    if (String(url).includes('action=steps')) return json({ steps: [{ id: 'facebook_posts', label: 'Facebook posts' }] });
    if (String(url).includes('marketing-results')) return json({ ok: true, rows: [] });
    return { ok: false, json: async () => ({ error: 'no' }) };
  });
  const host = { isConnected: true, innerHTML: '' };
  window.mkMountResults(host);
  await new Promise((r) => setTimeout(r, 30));
  const before = fetches.filter((u) => u.includes('marketing-results')).length;
  const btn = { dataset: { mksoc: 'collect' }, closest(sel) { return sel === '[data-mksoc]' ? this : null; } };
  document.dispatchEvent({ type: 'click', target: btn });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(fetches.filter((u) => u.includes('marketing-results')).length, before);
});
