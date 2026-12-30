/**
 * Monday slim brief (Q1400): pure builders + small loaders. Sales £ only; red = worse, green = better.
 */
import { addDaysYmd, DEFAULT_PROPERTY } from './shared.js';
import { selectAllPaged } from '../supabase-paged.js';
import { isAcademyInternalMember } from '../academy-internal-accounts.mjs';

export const AI_SOURCES = ['chatgpt', 'gemini', 'perplexity', 'claude', 'copilot', 'you.com'];
export const PAID_MEDIUM = new Set(['cpc', 'paid']);
export const CONV_TARGET = 2;
export const PEOPLE_PER_EVENT_TARGET = 3;
export const SHEET_MAX_AGE_DAYS = 8;
const DAY_MS = 86400000;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function monthName(n) {
  return MONTHS[(Number(n) || 1) - 1] || '';
}

export function addDays(ymd, n) {
  return addDaysYmd(ymd, n);
}

export function sheetAgeDays(uploadedIso, asOfYmd) {
  if (!uploadedIso || !asOfYmd) return null;
  const ymd = String(uploadedIso).slice(0, 10);
  return (Date.parse(`${asOfYmd}T12:00:00Z`) - Date.parse(`${ymd}T12:00:00Z`)) / DAY_MS;
}

export function isFirstMonday(weekStart) {
  return Number(String(weekStart || '').slice(8, 10)) <= 7;
}

export function voucherSeasonLive(asOfYmd) {
  const m = Number(String(asOfYmd).slice(5, 7));
  const d = Number(String(asOfYmd).slice(8, 10));
  if (m === 11) return true;
  return m === 12 && d <= 24;
}

export function csvHeartbeatOk(beat) {
  if (!beat?.run_at) return false;
  const ok = new Set(['ok', 'noop', 'paused']);
  return ok.has(beat.state) && Date.now() - Date.parse(beat.run_at) < 3 * 3600000;
}

export function likeForLikeWindows(asOfYmd) {
  const yesterday = addDays(asOfYmd, -1);
  const curFrom = `${yesterday.slice(0, 7)}-01`;
  const day = Number(yesterday.slice(8, 10));
  const prevMonthStart = addMonthsStart(curFrom, -1);
  const prevLast = lastDayOfMonth(prevMonthStart);
  const prevTo = `${prevMonthStart.slice(0, 8)}${String(Math.min(day, prevLast)).padStart(2, '0')}`;
  return { curFrom, curTo: yesterday, prevFrom: prevMonthStart, prevTo };
}

function addMonthsStart(ymd, n) {
  const [y, m] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-01`;
}

function lastDayOfMonth(monthStart) {
  const [y, m] = monthStart.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function isAiSource(source) {
  const s = String(source || '').toLowerCase();
  return AI_SOURCES.some((k) => s === k || s.includes(k));
}

export function isPaidMedium(medium) {
  return PAID_MEDIUM.has(String(medium || '').toLowerCase());
}

export function sumAiSessions(rows, from, to) {
  let n = 0;
  for (const r of rows || []) {
    const d = String(r.date || '').slice(0, 10);
    if (d < from || d > to) continue;
    if (!isAiSource(r.source) || isPaidMedium(r.medium)) continue;
    n += Number(r.sessions) || 0;
  }
  return n;
}

export function academyHeadlineCounts(members, asOfYmd, internalIds) {
  const end = addDays(asOfYmd, 30);
  const rows = (members || []).filter((m) => !isAcademyInternalMember(m.member_id || m.id, internalIds));
  const trials = rows.filter((m) => activeType(m, 'trial'));
  const annual = rows.filter((m) => activeType(m, 'annual'));
  const monthly = rows.filter((m) => activeType(m, 'monthly'));
  const paid = annual.filter((m) => m.plan_summary?.is_paid === true);
  const monthlyPaid = monthly.filter((m) => m.plan_summary?.is_paid === true);
  const inWindow = (iso) => {
    const d = String(iso || '').slice(0, 10);
    return d >= asOfYmd && d <= end;
  };
  return {
    trials_active: trials.length,
    trials_ending_30d: trials.filter((m) => inWindow(m.plan_summary?.expiry_date)).length,
    annual_paid: paid.length,
    monthly_paid: monthlyPaid.length,
    paid_total: paid.length + monthlyPaid.length,
    annual_renewing_30d: paid.filter((m) => inWindow(m.plan_summary?.current_period_end)).length,
    monthly_renewing_30d: monthlyPaid.filter((m) => inWindow(m.plan_summary?.current_period_end)).length,
    complimentary: annual.length - paid.length
  };
}

function activeType(row, type) {
  const plan = String(row?.plan_summary?.plan_type || '').toLowerCase();
  const status = String(row?.plan_summary?.status || '').toUpperCase();
  return plan === type && (status === 'ACTIVE' || status === 'TRIALING');
}

export function categoryGaps(categories) {
  return (categories || [])
    .filter((c) => !c.transfer)
    .map((c) => ({ ...c, gap: (Number(c.mtd) || 0) - (Number(c.target_month) || 0) }))
    .filter((c) => Math.abs(c.gap) >= 100)
    .sort((a, b) => a.gap - b.gap);
}

export function next90Rows(pipeline) {
  return (pipeline?.windows || []).filter((w) => w.key !== 'w3').flatMap((w) => w.rows || []);
}

export function toFill(row) {
  if (row.cap == null) return { text: '?', n: null, full: false };
  const left = Number(row.cap) - Number(row.booked || 0);
  if (left <= 0) return { text: 'Full', n: 0, full: true };
  return { text: String(left), n: left, full: false };
}

export function fillHeader(rows) {
  const bookedRows = (rows || []).filter((r) => Number(r.booked) > 0);
  const people = bookedRows.reduce((a, r) => a + (Number(r.booked) || 0), 0);
  const taken = bookedRows.reduce((a, r) => a + (Number(r.taken) || 0), 0);
  const places = bookedRows.reduce((a, r) => a + (toFill(r).n || 0), 0);
  const empty = (rows || []).filter((r) => !Number(r.booked)).map((r) => ({ name: r.name, date: r.date }));
  return { bookedEvents: bookedRows.length, people, taken, places, empty, events: (rows || []).length };
}

const MONTH_YEAR = /\s*[|–-]\s*(January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{4}/gi;
const NAME_ALIASES = [
  [/chesterton.*sunset/i, 'Chesterton Sunset'],
  [/chesterton.*sunrise/i, 'Chesterton Sunrise'],
  [/chesterton/i, 'Chesterton'],
  [/suffolk.*long exposure|long exposure.*suffolk/i, 'Suffolk Long Exposure'],
  [/snowdonia/i, 'Snowdonia'],
  [/vyrnwy/i, 'Lake Vyrnwy'],
  [/beginner|camera course/i, 'Beginners course']
];

/** Booking-sheet short name for the email (Q1625): strip workshop fluff, cap ~28 chars. */
export function shortEventName(name, max = 28) {
  const raw = String(name || '');
  let s = raw.replace(MONTH_YEAR, '')
    .replace(/\s*(Photography Workshop|Photo Workshop|residential)\b/gi, '')
    .replace(/\s*Landscape Photography\s*/gi, ' ')
    .replace(/\s*[-–|]+\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  for (const [re, alias] of NAME_ALIASES) {
    if (re.test(raw) || re.test(s)) { s = alias; break; }
  }
  if (s.length > max) s = `${s.slice(0, max - 1).trimEnd()}…`;
  return s;
}

export function capitaliseItem(label) {
  const s = String(label || '').trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

export function overduePhrase(n) {
  const c = Number(n) || 0;
  return c === 1 ? '1 quarter action overdue' : `${c} quarter actions overdue`;
}

/** Earliest pipeline date for a sale label (3wk Camera Course → Beginners, Chesterton → 9 Jan). */
export function matchSaleDate(label, rows) {
  const s = String(label || '').toLowerCase();
  const list = [...(rows || [])].sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
  const hit = list.find((r) => {
    const n = `${r.name || ''} ${r.title || ''}`.toLowerCase();
    if (/(beginner|camera course|3wk)/.test(s) && /beginner/.test(n)) return true;
    return s.split(/[^a-z0-9]+/).filter((t) => t.length >= 4).some((t) => n.includes(t));
  });
  return hit?.date || null;
}

export function peoplePerEvent(pipeline) {
  const n = pipeline?.next90 || { people: 0, events: 0 };
  if (!n.events) return null;
  return n.people / n.events;
}

export function strategyPace(brief) {
  const rows = (brief?.kpis?.length ? brief.kpis : brief?.kpi_scorecard) || [];
  let on = 0;
  let off = 0;
  let early = 0;
  for (const r of rows) {
    if (r.status === 'ok') on += 1;
    else if (r.status === 'n/a' || r.status === 'needs_plans') early += 1;
    else off += 1;
  }
  return { on, off, early, overdue: (brief?.overdue_actions || []).length };
}

export function toneVsTarget(value, target) {
  if (value == null || !target) return null;
  return value >= target ? 'green' : 'red';
}

export function toneDelta(delta, { invert = false } = {}) {
  if (delta == null || delta === 0) return null;
  const worse = invert ? delta > 0 : delta < 0;
  return worse ? 'red' : 'green';
}

export function pctChange(cur, prev) {
  if (cur == null || prev == null || !(prev > 0)) return null;
  return (cur - prev) / prev;
}

export function briefEventName(name) {
  return shortEventName(name);
}

export function titleCaseLabel(s) {
  return capitaliseItem(s);
}

function check(id, ok, detail) {
  return { id, ok: Boolean(ok), detail };
}

function revenueSyncOk(steps) {
  const row = (steps || []).find((s) => s.key === 'revenue_sync');
  if (!row) return true;
  return row.ok === true;
}

/** Hold only when sales / bookings figures could be wrong (Q1400). */
export function assessSalesHold(inp) {
  const age = sheetAgeDays(inp.sheetUploaded, inp.asOfYmd);
  const failedSales = (inp.steps || []).filter((s) => (s.key === 'revenue_sync' || s.key === 'sync_csv') && !s.ok).map((s) => s.key);
  const checks = [
    check('booking_sheet_age', !inp.asOfYmd || (age != null && age <= SHEET_MAX_AGE_DAYS),
      !inp.asOfYmd ? 'sheet age not checked' : (age == null ? 'Booking Sheet upload time unknown' : `Booking Sheet uploaded ${Math.round(age)} days ago; limit ${SHEET_MAX_AGE_DAYS}`)),
    check('revenue_sync', revenueSyncOk(inp.steps), revenueSyncOk(inp.steps) ? 'revenue_sync ok' : 'revenue_sync failed'),
    check('sync_csv', inp.csvSyncOk !== false, inp.csvSyncOk === false ? 'sync_csv failed' : 'CSV auto-sync healthy'),
    check('bookings_source', inp.bookingsSourceOk !== false, inp.bookingsSourceOk === false ? 'bookings source missing' : 'bookings source present'),
    check('sources_refreshed', failedSales.length === 0,
      failedSales.length ? `not refreshed this week: ${failedSales.join(', ')}` : 'sales and bookings sources refreshed')
  ];
  const failures = checks.filter((c) => !c.ok);
  return { held: failures.length > 0, checks, failures };
}

export async function loadAiVisitsLikeForLike(sb, propertyUrl, asOfYmd) {
  const win = likeForLikeWindows(asOfYmd);
  let data;
  try {
    data = await selectAllPaged(
      () => sb.from('ga4_channel_sessions_daily')
        .select('date, source, medium, sessions')
        .eq('property_url', propertyUrl || DEFAULT_PROPERTY)
        .gte('date', win.prevFrom)
        .lte('date', win.curTo),
      ['date', 'source', 'medium']
    );
  } catch (error) {
    return { ...win, cur: null, prev: null, pct: null, bookings: null, error: error.message };
  }
  const cur = sumAiSessions(data, win.curFrom, win.curTo);
  const prev = sumAiSessions(data, win.prevFrom, win.prevTo);
  const { data: tx } = await sb.from('booking_sheet_transactions')
    .select('amount, txn_date, is_jlr, booking_source')
    .eq('property_url', propertyUrl || DEFAULT_PROPERTY)
    .gte('txn_date', win.curFrom)
    .lte('txn_date', win.curTo)
    .limit(2000);
  let bookings = 0;
  for (const r of tx || []) {
    if (r.is_jlr || !(Number(r.amount) > 0)) continue;
    if (!/(chatgpt|gemini|perplexity|claude|copilot|you\.com)/i.test(String(r.booking_source || ''))) continue;
    bookings += 1;
  }
  return { ...win, cur, prev, pct: pctChange(cur, prev), bookings };
}

export async function loadVoucherSeason(sb, propertyUrl, asOfYmd) {
  const year = Number(asOfYmd.slice(0, 4));
  const month = Number(asOfYmd.slice(5, 7));
  const { data, error } = await sb.from('booking_sheet_monthly_category')
    .select('year, month, revenue_amount')
    .eq('property_url', propertyUrl || DEFAULT_PROPERTY)
    .eq('category_order', 8)
    .in('year', [year, year - 1])
    .in('month', [11, 12]);
  if (error) return { thisSeason: null, lastSeason: null, error: error.message };
  const sum = (y, upTo) => (data || [])
    .filter((r) => r.year === y && r.month <= upTo && r.month >= 11)
    .reduce((a, r) => a + Number(r.revenue_amount || 0), 0);
  const upTo = month >= 11 ? month : 12;
  return { thisSeason: Math.round(sum(year, upTo)), lastSeason: Math.round(sum(year - 1, 12)) };
}
