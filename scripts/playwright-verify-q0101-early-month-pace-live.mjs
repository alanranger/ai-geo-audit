/**
 * Live proof: full-year forecast early-month pace floor.
 *   LIVE=1 node scripts/playwright-verify-q0101-early-month-pace-live.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const ENV = Object.fromEntries(
  fs.readFileSync('.env.vercel.prod', 'utf8').split(/\r?\n/)
    .filter((l) => /^[A-Z_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^"|"$/g, '').trim()])
);
const BASE = process.env.DASH_BASE || 'https://ai-geo-audit.vercel.app';
const DRIVE = 'C:/Users/alan/Google Drive/Claude shared resources/Cursor Outputs for Claude/q0101-early-month-pace';
fs.mkdirSync(DRIVE, { recursive: true });

const gbp = (t) => Number(String(t || '').replace(/[£,\s]/g, '').replace(/[−–]/g, '-'));

const browser = await chromium.launch({ headless: true, channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1700, height: 1200 } });
await page.addInitScript((k) => {
  sessionStorage.setItem('arp_admin_key', k);
}, ENV.ARP_ADMIN_KEY);

await page.goto(`${BASE}/audit-dashboard.html#revenue-truth`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(
  () => document.querySelector('#rt-position-body')?.innerText?.includes('Full year'),
  null,
  { timeout: 240000 }
);
await page.waitForTimeout(1500);

async function readPosition() {
  const text = (await page.locator('#rt-position-body').innerText()).replace(/\s+/g, ' ');
  const forecast = text.match(/Forecast £([\d,]+)/)?.[1];
  const pct = text.match(/(\d+)%/)?.[1];
  const defcon = text.match(/DEFCON (\d)/)?.[1];
  const booked = text.match(/Booked £([\d,]+)/)?.[1];
  return { text, forecastGbp: gbp(forecast), pct: Number(pct), defcon: Number(defcon), bookedGbp: gbp(booked) };
}

let rev = await readPosition();
assert.ok(rev.forecastGbp > 58000 && rev.forecastGbp < 61000, `Revenue forecast ${rev.forecastGbp}`);
assert.equal(rev.defcon, 2, `DEFCON ${rev.defcon}`);
await page.locator('#rt-position-body').screenshot({ path: path.join(DRIVE, 'where-we-are-revenue.png') });

await page.click('#rt-position-body [data-pos-basis="gp"]');
await page.waitForTimeout(800);
let gp = await readPosition();
await page.locator('#rt-position-body').screenshot({ path: path.join(DRIVE, 'where-we-are-gp.png') });

await browser.close();
const out = { ok: true, rev, gp, shots: DRIVE };
fs.writeFileSync(path.join(DRIVE, 'numbers.json'), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));