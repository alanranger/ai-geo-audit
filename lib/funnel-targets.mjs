/**
 * Pipeline & Funnel's view of the one target set (lib/targets-master.mjs): this month's per-tier targets, the
 * sales target from the Booking Sheet, the funnel KPI targets and the Profit Pyramid band. Money-page tiers are
 * Booking Sheet categories; their GP % is the category GP rate (one GP method).
 */
const round = (n) => Math.round(Number(n) || 0);

function catAmt(cats, o) {
  return Number(cats?.[o] ?? cats?.[String(o)] ?? 0);
}

/** Booking Sheet category YTD: column J × months elapsed (inclusive). */
export function sheetYtdTarget(cats, orders, _weighting, monthIdx) {
  return round(orders.reduce((a, o) => a + catAmt(cats, o), 0) * (monthIdx + 1));
}

function tierFigures(perTier, orders, monthIdx, sheet) {
  const rows = perTier.filter((t) => orders.includes(t.category_order));
  const monthly = Array.from({ length: 12 }, (_, i) => rows.reduce((a, t) => a + (t.revenue_monthly?.[i] || 0), 0));
  const revenue = monthly[monthIdx];
  const gp = rows.reduce((a, t) => a + (t.gp_monthly?.[monthIdx] || 0), 0);
  const ytd = sheet?.category_targets
    ? sheetYtdTarget(sheet.category_targets, orders, sheet.weighting, monthIdx)
    : round(monthly.slice(0, monthIdx + 1).reduce((a, v) => a + v, 0));
  return {
    monthly_target: round(revenue),
    ytd_target: ytd,
    year_target: round(monthly.reduce((a, v) => a + v, 0)),
    gross_profit_pct: revenue > 0 ? round((gp / revenue) * 100) : null
  };
}

/** Monthly band = this month's seasonal survival → stretch 2; yearly band = the full-year figures; flat panel value = bills line. */
function pyramidBand(master, monthIdx, revenueFor) {
  const tm = master.this_month;
  const money = master.money;
  const sheetMonth = master.by_year?.[master.year]?.sales_survival?.[monthIdx];
  const sheetAnnual = master.by_year?.[master.year]?.sales_annual;
  return {
    gp_low_monthly: round(tm.survival),
    gp_high_monthly: round(tm.stretch2),
    revenue_low_monthly: sheetMonth != null ? round(sheetMonth) : null,
    revenue_high_monthly: revenueFor(tm.stretch2),
    gp_low_annual: round(money.survival_annual),
    gp_high_annual: round(money.stretch2_annual),
    revenue_low_annual: sheetAnnual != null ? round(sheetAnnual) : null,
    revenue_high_annual: revenueFor(money.stretch2_annual),
    bills_line_gp_monthly: round(money.bills_line),
    bills_line_revenue_monthly: revenueFor(money.bills_line)
  };
}

/** Survival revenue and GP for the days start..end (inclusive): each day = its month's seasonal target ÷ days in month. */
export function windowSurvival(ft, startIso, endIso) {
  const out = { revenue: 0, gp: 0 };
  if (!ft || !startIso || !endIso) return out;
  for (let d = new Date(`${startIso}T12:00:00Z`); d <= new Date(`${endIso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) {
    const m = d.getUTCMonth();
    const dim = new Date(Date.UTC(d.getUTCFullYear(), m + 1, 0)).getUTCDate();
    out.revenue += (ft.seasonal_revenue?.[m] || 0) / dim;
    out.gp += (ft.seasonal_gp?.[m] || 0) / dim;
  }
  return { revenue: round(out.revenue), gp: round(out.gp) };
}

/** @param {object} master loadTargetsMaster() result; @param {{id:string, categories:number[]}[]} tiers */
export function funnelTargetsFrom(master, tiers) {
  const monthIdx = master.this_month.month - 1;
  const money = master.money;
  const sheetMonthly = master.by_year?.[master.year]?.sales_survival;
  const sheetAnnual = master.by_year?.[master.year]?.sales_annual;
  const mixAnnual = master.revenue_equivalent.survival_annual;
  const margin = mixAnnual > 0 ? money.survival_annual / mixAnnual : null;
  const revenueFor = (gpMonthly) => (margin ? round(gpMonthly / margin) : null);
  return {
    tiers: Object.fromEntries(tiers.map((t) => [t.id, tierFigures(master.per_tier, t.categories || [], monthIdx, {
      category_targets: master.category_targets,
      weighting: master.seasonal?.weighting
    })])),
    seasonal_revenue: Array.isArray(sheetMonthly) ? sheetMonthly : null,
    seasonal_gp: master.seasonal.survival,
    gp_rates: master.gp_rates,
    annual_revenue: sheetAnnual != null ? round(sheetAnnual) : null,
    target_mix_margin: margin,
    gp_ytd: round(master.ytd.survival),
    gp_annual: round(money.survival_annual),
    kpi: master.funnel_targets,
    pyramid: pyramidBand(master, monthIdx, revenueFor),
    source: `Targets panel (${master.sources.money}; pattern ${master.sources.pattern}; GP ${master.sources.gp_rates})`
  };
}
