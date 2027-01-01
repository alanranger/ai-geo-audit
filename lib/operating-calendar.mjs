/**
 * One calendar for current / previous year, YTD, Oct–Sep FY and quarters.
 * FY starts 1 Oct. Q1 Oct–Dec, Q2 Jan–Mar, Q3 Apr–Jun, Q4 Jul–Sep.
 * Do not hard-code a year elsewhere — import this.
 */
export function operatingCalendar(now = new Date()) {
  const d = now instanceof Date ? now : new Date(now);
  const currentYear = d.getUTCFullYear();
  const currentMonth = d.getUTCMonth() + 1;
  const fyStartYear = currentMonth >= 10 ? currentYear : currentYear - 1;
  const previousYear = currentYear - 1;
  const priorYear = currentYear - 2;
  return {
    currentYear,
    previousYear,
    priorYear,
    currentMonth,
    fyStartYear,
    fyStart: `${fyStartYear}-10-01`,
    fyEnd: `${fyStartYear + 1}-09-30`,
    fyLabel: `${fyStartYear}\u2013${String(fyStartYear + 1).slice(2)}`,
    ytdStart: `${currentYear}-01-01`,
    findingsOlder: `${priorYear}->${previousYear}`,
    findingsNewer: `${previousYear}->${currentYear}`
  };
}

export function fyQuarters(now = new Date()) {
  const { fyStartYear } = operatingCalendar(now);
  const y1 = fyStartYear + 1;
  return [
    { key: 'q1', label: `Q1 \u00b7 Oct\u2013Dec ${fyStartYear}`, start_date: `${fyStartYear}-10-01`, end_date: `${fyStartYear}-12-31` },
    { key: 'q2', label: `Q2 \u00b7 Jan\u2013Mar ${y1}`, start_date: `${y1}-01-01`, end_date: `${y1}-03-31` },
    { key: 'q3', label: `Q3 \u00b7 Apr\u2013Jun ${y1}`, start_date: `${y1}-04-01`, end_date: `${y1}-06-30` },
    { key: 'q4', label: `Q4 \u00b7 Jul\u2013Sep ${y1}`, start_date: `${y1}-07-01`, end_date: `${y1}-09-30` }
  ];
}

/** Year for a month with no explicit year, using the Oct–Sep FY. */
export function yearForMonth(month1to12, now = new Date()) {
  const m = Number(month1to12);
  const { fyStartYear } = operatingCalendar(now);
  return m >= 10 ? fyStartYear : fyStartYear + 1;
}

export function findingsWindowStem(window) {
  return String(window || '').replace('->', '_to_');
}

/** Slot keys y2024 / y2025 / y2026_ytd stay stable; years roll with the calendar. */
export function slotYearMap(now = new Date()) {
  const { priorYear, previousYear, currentYear } = operatingCalendar(now);
  return { y2024: priorYear, y2025: previousYear, y2026_ytd: currentYear };
}

export function yearColumnLabels(now = new Date()) {
  const { priorYear, previousYear, currentYear } = operatingCalendar(now);
  const s = (y) => String(y).slice(-2);
  return {
    prior: String(priorYear),
    prev: String(previousYear),
    curr: String(currentYear),
    currYtd: `${currentYear} YTD`,
    currAnn: `${currentYear} ann.`,
    currHash: `${currentYear} #`,
    prevHash: `${previousYear} #`,
    prevYr: `${previousYear} YR`,
    dNewer: `\u0394 ${s(previousYear)}\u2192${s(currentYear)}`,
    dOlder: `\u0394 ${s(priorYear)}\u2192${s(previousYear)}`
  };
}
