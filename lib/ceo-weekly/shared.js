/**
 * Monday CEO weekly report — shared helpers (London week boundaries).
 */
import { cronOrAdmin } from '../api/cronAuth.js';

export const DEFAULT_PROPERTY = 'https://www.alanranger.com';
export const CEO_REPORT_TO = process.env.CEO_WEEKLY_REPORT_TO || 'info@alanranger.com';

/** First Monday week_start (YYYY-MM-DD) that sends the slim 7-section brief (Alan approved 21 Dec 2026). */
export const SLIM_BRIEF_LIVE_FROM_WEEK = '2026-12-28';

export function slimBriefLive(weekStart) {
  return String(weekStart || '') >= SLIM_BRIEF_LIVE_FROM_WEEK;
}

/** "1 post" vs "2 posts" for count labels in the slim email. */
export function countLabel(n, one, many) {
  const x = Number(n) || 0;
  return `${x.toLocaleString('en-GB')} ${x === 1 ? one : many}`;
}

/** Monday date (YYYY-MM-DD) in Europe/London for the week containing `d`. */
export function londonWeekStartYmd(d = new Date()) {
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short'
  });
  const parts = Object.fromEntries(fmt.formatToParts(d).map((p) => [p.type, p.value]));
  const ymd = `${parts.year}-${parts.month}-${parts.day}`;
  const map = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };
  const offset = map[parts.weekday] ?? 0;
  const utc = Date.parse(`${ymd}T12:00:00Z`);
  return new Date(utc - offset * 86400000).toISOString().slice(0, 10);
}

export function addDaysYmd(ymd, days) {
  const t = Date.parse(`${ymd}T12:00:00Z`) + days * 86400000;
  return new Date(t).toISOString().slice(0, 10);
}

export function fmtGbp(n) {
  if (n == null || !Number.isFinite(Number(n))) return '—';
  return `£${Math.round(Number(n)).toLocaleString('en-GB')}`;
}

export function fmtNum(n) {
  if (n == null || !Number.isFinite(Number(n))) return '—';
  return Math.round(Number(n)).toLocaleString('en-GB');
}

/** Non-money WoW: ▲/▼/→ + value (mock glyph set). */
export function deltaArrow(curr, prev) {
  if (curr == null || prev == null || !Number.isFinite(Number(curr)) || !Number.isFinite(Number(prev))) {
    return { delta: null, arrow: '→', label: 'n/a' };
  }
  const d = Number(curr) - Number(prev);
  if (Math.abs(d) < 0.0001) return { delta: 0, arrow: '→', label: '0' };
  const arrow = d > 0 ? '▲' : '▼';
  return { delta: d, arrow, label: `${arrow} ${fmtNum(Math.abs(d))}` };
}

/** Money WoW: ▲/▼ + £value (mock format e.g. ▼ £1,100). */
export function moneyDeltaArrow(curr, prev) {
  if (curr == null || prev == null || !Number.isFinite(Number(curr)) || !Number.isFinite(Number(prev))) {
    return { delta: null, arrow: '→', label: 'n/a' };
  }
  const d = Number(curr) - Number(prev);
  if (Math.abs(d) < 0.0001) return { delta: 0, arrow: '→', label: '→ £0' };
  const arrow = d > 0 ? '▲' : '▼';
  return { delta: d, arrow, label: `${arrow} £${fmtNum(Math.abs(d))}` };
}

/** Vercel Cron / internal jobs (Bearer CRON_SECRET) or the dashboard admin key — see lib/api/cronAuth.js. */
export function authoriseCron(req) {
  return !!cronOrAdmin(req);
}

export function sendJson(res, status, body) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.status(status).send(JSON.stringify(body));
}
