/**
 * Slim Monday CEO email (Q1400): 7 sections, one column, 375px-safe. Red = worse, green = better.
 */
import { fmtGbp, fmtNum } from './shared.js';
import { buildRemindersCard } from './ops-reminders.js';
import { renderSectionGHtml } from './sectionG.js';
import {
  monthName, voucherSeasonLive, isFirstMonday, categoryGaps, next90Rows, toFill, fillHeader,
  strategyPace, toneVsTarget, toneDelta, pctChange, CONV_TARGET,
  briefEventName, titleCaseLabel, matchSaleDate, overduePhrase
} from './slim-data.js';
import { cleanName } from './brief-layout.js';

const FF = 'font-family:Arial,Helvetica,sans-serif';
const GREEN = '#067647';
const BAR_GREEN = '#1f9d5a';
const RED = '#b42318';
const BAR_REMAIN = '#f6b8ad';
const GREY = '#667085';
const LABEL_DARK = '#475467';
const FIGURE = '#14201d';
const TILE_BORDER = '#e3e8e6';
const NAVY = '#0f2740';
const SPAM_FAIL = 30;
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function londonDate(iso) {
  try {
    return new Date(iso || Date.now()).toLocaleDateString('en-GB', {
      day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London'
    });
  } catch {
    return '';
  }
}

function dayLabel(ymd) {
  const d = new Date(`${ymd}T12:00:00Z`);
  return `${d.getUTCDate()} ${MONTHS_SHORT[d.getUTCMonth()]}`;
}

function pad(inner) {
  return `<tr><td style="padding:12px 16px;${FF}">${inner}</td></tr>`;
}

function heading(n, title) {
  return `<tr><td style="padding:22px 16px 8px;"><div style="border-top:1px solid #d0d5dd;padding-top:12px;color:${NAVY};font-size:17px;font-weight:800;${FF}">${n} · ${esc(title)}</div></td></tr>`;
}

function toneColor(tone) {
  if (tone === 'green') return GREEN;
  if (tone === 'red') return RED;
  return '#101828';
}

function targetBar(donePct) {
  const done = Math.max(0, Math.min(100, Number(donePct) || 0));
  const left = 100 - done;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0;"><tr>
    <td style="background:${BAR_GREEN};height:10px;width:${done}%;"></td>
    <td style="background:${BAR_REMAIN};height:10px;width:${left}%;"></td>
  </tr></table>`;
}

function splitBarFoot(doneText, todoText) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:12px;margin-top:4px;"><tr>
    <td style="color:${BAR_GREEN};font-weight:700;${FF}">${esc(doneText)}</td>
    <td align="right" style="color:${RED};font-weight:700;${FF}">${esc(todoText)}</td>
  </tr></table>`;
}

function whiteTile(body) {
  return pad(`<div style="background:#fff;border:1px solid ${TILE_BORDER};border-radius:10px;padding:14px;${FF}">${body}</div>`);
}

function renderHeader(metrics) {
  const runAt = metrics.generated_at || new Date().toISOString();
  return `<tr><td style="background:${NAVY};padding:20px 16px;">
    <div style="color:#8fb0d0;font-size:12px;letter-spacing:.4px;font-weight:600;${FF}">ALAN RANGER PHOTOGRAPHY · WEEKLY BUSINESS BRIEF</div>
    <div style="color:#ffffff;font-size:22px;font-weight:700;margin-top:4px;${FF}">Monday brief · as of ${esc(londonDate(runAt))}</div>
  </td></tr>`;
}

function salesTile(s) {
  if (!s?.available) return whiteTile(`<div style="font-size:15px;color:${GREY}">Sales tab unavailable</div>`);
  const name = monthName(s.month);
  const donePct = s.month_target ? Math.round((s.mtd / s.month_target) * 100) : 0;
  const remain = Math.max(0, (Number(s.month_target) || 0) - (Number(s.mtd) || 0));
  const forecast = s.on_pace_visible && s.on_pace_for != null
    ? `On pace for ${fmtGbp(s.on_pace_for)}`
    : 'Pace shown from week 2';
  const need = s.per_day_needed != null ? `${fmtGbp(s.per_day_needed)} a day needed · ${s.working_days_left} working days left` : `${s.working_days_left} working days left`;
  return whiteTile(
    `<div style="font-size:12px;font-weight:700;color:${LABEL_DARK};${FF}">${esc(name)} sales so far</div>
    <div style="font-size:22px;font-weight:800;color:${FIGURE};margin-top:4px;${FF}">${fmtGbp(s.mtd)} of ${fmtGbp(s.month_target)}</div>
    ${targetBar(donePct)}
    ${splitBarFoot(`${fmtGbp(s.mtd)} done`, `${fmtGbp(remain)} to go`)}
    <div style="font-size:15px;color:#101828;margin-top:8px;${FF}">${esc(forecast)}</div>
    <div style="font-size:12px;color:${GREY};margin-top:4px;${FF}">${esc(need)}</div>`
  );
}

function ytdTile(s) {
  if (!s?.available) return '';
  const pct = s.ytd_target ? Math.round((s.ytd_actual / s.ytd_target) * 100) : 0;
  const remain = Math.max(0, (Number(s.ytd_target) || 0) - (Number(s.ytd_actual) || 0));
  const donePct = s.ytd_target ? Math.round((Math.min(s.ytd_actual, s.ytd_target) / s.ytd_target) * 100) : 0;
  return whiteTile(
    `<div style="font-size:12px;font-weight:700;color:${LABEL_DARK};${FF}">Year to date</div>
    <div style="font-size:22px;font-weight:800;color:${FIGURE};margin-top:4px;${FF}">${fmtGbp(s.ytd_actual)} of ${fmtGbp(s.ytd_target)}</div>
    ${targetBar(donePct)}
    ${splitBarFoot(`${fmtGbp(s.ytd_actual)} done (${pct}%)`, `${fmtGbp(remain)} to go`)}`
  );
}

function next90Tile(pipeline) {
  const rows = next90Rows(pipeline);
  const h = fillHeader(rows);
  const slotTotal = h.people + h.places;
  const donePct = slotTotal ? Math.round((h.people / slotTotal) * 100) : 0;
  return whiteTile(
    `<div style="font-size:12px;font-weight:700;color:${LABEL_DARK};${FF}">Next 90 days</div>
    <div style="font-size:22px;font-weight:800;color:${FIGURE};margin-top:4px;${FF}">${h.people} people · ${h.bookedEvents} events booked</div>
    ${targetBar(donePct)}
    ${splitBarFoot(`${h.people} people booked`, `${h.places} places to fill`)}
    <div style="font-size:12px;color:${GREY};margin-top:6px;${FF}">${h.events} events · ${h.empty.length} still empty · ${fmtGbp(h.taken)} taken</div>`
  );
}

function academyTile(ac) {
  const conv = ac?.conv_mtd;
  const tone = conv == null ? null : toneVsTarget(conv, CONV_TARGET);
  const convBit = conv == null ? '—' : fmtNum(conv);
  return whiteTile(
    `<div style="font-size:12px;font-weight:700;color:${LABEL_DARK};margin-bottom:8px;${FF}">Academy</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;${FF}">
      <tr><td style="padding:4px 0;">Trials</td><td align="right" style="padding:4px 0;font-weight:700;color:${FIGURE};">${fmtNum(ac?.trials_active)} active</td><td align="right" style="padding:4px 0;color:${GREY};font-size:12px;">${fmtNum(ac?.trials_ending_30d)} ending</td></tr>
      <tr><td style="padding:4px 0;">Annual (paid)</td><td align="right" style="padding:4px 0;font-weight:700;color:${FIGURE};">${fmtNum(ac?.annual_paid)} active</td><td align="right" style="padding:4px 0;color:${GREY};font-size:12px;">${fmtNum(ac?.annual_renewing_30d)} renewing</td></tr>
    </table>
    <div style="font-size:15px;margin-top:8px;${FF}">Trials converted this month <span style="color:${toneColor(tone)};font-weight:700;">${convBit} (target ${CONV_TARGET})</span> · ${fmtNum(ac?.complimentary)} complimentary</div>`
  );
}

function aiTile(ai) {
  if (!ai || ai.cur == null) return whiteTile(`<div style="font-size:15px;color:${GREY}">AI visits unavailable${ai?.error ? `: ${esc(ai.error)}` : ''}</div>`);
  const pct = ai.pct == null ? null : Math.round(ai.pct * 100);
  const tone = toneDelta(ai.pct);
  const change = pct == null ? '—' : `${pct > 0 ? '+' : ''}${pct}%`;
  return whiteTile(
    `<div style="font-size:12px;font-weight:700;color:${LABEL_DARK};${FF}">Visits from AI assistants</div>
    <div style="font-size:22px;font-weight:800;color:${FIGURE};margin-top:4px;${FF}">${fmtNum(ai.cur)} vs ${fmtNum(ai.prev)}</div>
    <div style="font-size:15px;${FF}"><span style="color:${toneColor(tone)};font-weight:700;">${esc(change)} like for like</span> · ${fmtNum(ai.bookings)} AI-sourced bookings this month</div>
    <div style="font-size:12px;color:${GREY};margin-top:4px;${FF}">Day 1–yesterday vs same days last month · ChatGPT ads not counted</div>`
  );
}

function saleLine(item) {
  const label = titleCaseLabel(item.label);
  const left = item.date ? `${label} · ${item.date}` : label;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-bottom:1px solid #eef1f5;"><tr>
    <td style="padding:6px 0;font-size:15px;${FF}">${esc(left)}</td>
    <td align="right" style="padding:6px 0;font-size:15px;font-weight:700;white-space:nowrap;${FF}">${fmtGbp(item.amount)}</td>
  </tr></table>`;
}

function section2(metrics) {
  const w = metrics.week_sales || {};
  const rows = next90Rows(metrics.pipeline);
  const items = (w.items || []).map((item) => {
    if (item.date) return item;
    const ymd = matchSaleDate(item.label, rows);
    return ymd ? { ...item, date: dayLabel(ymd) } : item;
  });
  const list = items.length ? items.map(saleLine).join('') : `<div style="font-size:15px;color:${GREY};${FF}">No sales this week</div>`;
  return `${heading(2, 'New sales this week')}
  ${pad(`<div style="font-size:16px;font-weight:700;margin-bottom:8px;${FF}">${fmtGbp(w.total || 0)} total · ${fmtNum(w.count || 0)} sales</div>${list}`)}`;
}

function section3(metrics) {
  const asOf = (metrics.generated_at || '').slice(0, 10) || metrics.slim?.asOfYmd;
  if (!voucherSeasonLive(asOf || '2026-12-21')) return '';
  const v = metrics.slim?.voucher || {};
  return `${heading(3, 'Gift voucher push')}
  ${pad(`<div style="font-size:15px;${FF}">Social and ads only · this season ${fmtGbp(v.thisSeason)} against last season ${fmtGbp(v.lastSeason)}</div>`)}`;
}

function whoLine(row) {
  if (!row.who?.length) return '';
  const names = row.who.filter((w) => !w.jlr).map((w) => cleanName(w.name));
  const jlr = row.who.filter((w) => w.jlr).length;
  if (jlr) names.push(`${jlr} JLR`);
  return `<div style="font-size:12px;color:${GREY};margin-top:2px;${FF}">${esc(names.join(', '))}</div>`;
}

function fillRow(row) {
  const fill = toFill(row);
  const fillColor = fill.full ? GREEN : (fill.n == null ? '#101828' : RED);
  const due = row.due ? `<div style="font-size:12px;color:${RED};">${fmtGbp(row.due)} due</div>` : '';
  return `<tr>
    <td style="padding:8px 4px;border-top:1px solid #eef1f5;vertical-align:top;font-size:15px;${FF}">${esc(briefEventName(row.name))}<div style="font-size:12px;color:${GREY};">${esc(dayLabel(row.date))}</div>${whoLine(row)}</td>
    <td style="padding:8px 4px;border-top:1px solid #eef1f5;vertical-align:top;font-size:15px;white-space:nowrap;${FF}">${row.booked} of ${row.cap ?? '?'}</td>
    <td style="padding:8px 4px;border-top:1px solid #eef1f5;vertical-align:top;font-size:15px;font-weight:700;color:${fillColor};${FF}">${esc(fill.text)}</td>
    <td align="right" style="padding:8px 4px;border-top:1px solid #eef1f5;vertical-align:top;font-size:15px;white-space:nowrap;${FF}">${fmtGbp(row.taken)}${due}</td>
  </tr>`;
}

function section4(pipeline) {
  const rows = next90Rows(pipeline);
  const h = fillHeader(rows);
  const bookedRows = rows.filter((r) => Number(r.booked) > 0);
  const empty = h.empty.length
    ? `<div style="font-size:15px;margin-top:8px;${FF}">0 bookings: ${h.empty.map((e) => `${esc(briefEventName(e.name))} ${esc(dayLabel(e.date))}`).join(' · ')}</div>`
    : '';
  return `${heading(4, 'Events and places to fill, next 90 days')}
  ${pad(`<div style="font-size:15px;margin-bottom:8px;${FF}">${h.bookedEvents} events booked · ${h.people} people · ${fmtGbp(h.taken)} taken · <b>${h.places} places to fill</b></div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
      <tr style="color:${GREY};font-size:12px;">
        <td style="padding:4px;">Event</td><td style="padding:4px;">Booked</td><td style="padding:4px;white-space:nowrap;">Left</td><td align="right" style="padding:4px;">£ taken</td>
      </tr>
      ${bookedRows.map(fillRow).join('')}
    </table>${empty}`)}`;
}

function gapRow(c) {
  const target = Number(c.target_month) || 0;
  const mtd = Number(c.mtd) || 0;
  const over = target > 0 && mtd > target;
  const donePct = target > 0 ? Math.round((Math.min(mtd, target) / target) * 100) : 0;
  const barHtml = over
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0;"><tr><td style="background:${BAR_GREEN};height:10px;"></td></tr></table>`
    : targetBar(donePct);
  const foot = over
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:12px;margin-top:4px;"><tr>
        <td style="color:${BAR_GREEN};font-weight:700;${FF}">${fmtGbp(mtd - target)} over target</td>
      </tr></table>`
    : splitBarFoot(`${fmtGbp(mtd)} done`, `${fmtGbp(Math.max(0, target - mtd))} to go`);
  return `<div style="margin:0 0 16px;${FF}">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:15px;margin-bottom:4px;"><tr>
      <td style="font-weight:700;">${esc(c.label)}</td>
      <td align="right" style="color:${GREY};font-size:12px;">target ${fmtGbp(target)}</td>
    </tr></table>
    ${barHtml}${foot}
  </div>`;
}

function section5(sales) {
  const rows = categoryGaps(sales?.categories);
  const body = rows.length ? rows.map((c) => gapRow(c)).join('') : `<div style="font-size:15px;color:${GREY};">No category gap of £100 or more</div>`;
  return `${heading(5, `${monthName(sales?.month)} by category`)}${pad(body)}`;
}

function section6(metrics) {
  const p = strategyPace(metrics.strategy);
  const overdue = p.overdue > 0
    ? ` · <span style="color:${RED};font-weight:700;">${overduePhrase(p.overdue)}</span>`
    : '';
  const first = isFirstMonday(metrics.week_start);
  const monthly = first ? monthlyReview(metrics) : '';
  return `${heading(6, 'Strategy')}
  ${pad(`<div style="font-size:15px;${FF}">Strategy scorecard: ${p.on} on pace · ${p.off} off pace · ${p.early} too early${overdue}</div>`)}
  ${monthly}`;
}

function monthlyReview(metrics) {
  const sc = metrics.strategy?.scorecard || {};
  const gp = sc.gp || {};
  const ret = sc.returning || {};
  const sales3 = gp.t3_sales != null ? `<div style="font-size:15px;margin:8px 0;${FF}">3-month sales ${fmtGbp(gp.t3_sales)} against survival ${fmtGbp(gp.survival)}</div>` : '';
  const gpLine = gp.t3 != null ? `<div style="font-size:15px;margin:8px 0;${FF}">GP 3-month average ${fmtGbp(gp.t3)} (scorecard GP row) vs survival ${fmtGbp(gp.survival)}</div>` : '';
  const retLine = `<div style="font-size:15px;margin:8px 0;${FF}">Returning-client sales ${fmtGbp(ret.r12)} · pace ${fmtGbp(ret.pace)} vs ${fmtGbp(ret.target || 23000)} target</div>`;
  return `${pad(`<div style="font-size:16px;font-weight:700;margin-bottom:8px;${FF}">Monthly review</div>${sales3}${gpLine}${retLine}`)}
  ${metrics.section_g && !metrics.section_g.error ? renderSectionGHtml(metrics.section_g) : ''}`;
}

function seoRows(metrics) {
  const acq = metrics.acquisition || {};
  const rk = metrics.rankings || {};
  const surf = metrics.surfaces || {};
  const bl = metrics.backlinks || {};
  const sh = metrics.seo_health || {};
  const llm = metrics.llm || {};
  const clicks = acq.gsc_clicks || {};
  const clickPct = clicks.wow?.pct != null ? clicks.wow.pct / 100 : pctChange(clicks.value, clicks.value - (clicks.wow?.delta || 0));
  const page1 = rk.page1;
  const tracked = rk.tracked || 94;
  const page1Pct = pctChange(page1, page1 - (rk.wow?.page1?.delta || 0));
  const pos = rk.avg_position;
  const posD = rk.wow?.avg_position?.delta;
  const posPrev = pos != null && posD != null && Number.isFinite(Number(posD))
    ? Number(pos) - Number(posD)
    : null;
  const posNow = pos != null
    ? (posPrev != null ? `${Number(pos).toFixed(1)} (was ${posPrev.toFixed(1)})` : Number(pos).toFixed(1))
    : '—';
  const aio = surf.ai_overview?.pct;
  const aioD = surf.ai_overview?.wow?.delta;
  const map = surf.map_pack?.pct;
  const mapD = surf.map_pack?.wow?.delta;
  const rd = bl.referring_domains;
  const rdD = bl.wow?.referring_domains?.delta;
  const spam = bl.spam_score;
  const spamD = bl.wow?.spam_score?.delta;
  const named = namedCell(llm);
  return [
    rowOf('Google search clicks', '28 days · Search Console', fmtNum(clicks.value), clickPct, clickPct != null && clickPct < -0.25),
    rowOf('Page-1 keywords', `of ${tracked} tracked`, `${fmtNum(page1)} / ${fmtNum(tracked)}`, page1Pct, page1Pct != null && page1Pct < -0.1),
    rowOf('Average position', 'tracked keywords · lower is better', posNow, posD, posD != null && posD > 0, { invert: true, lowerBetter: true }),
    rowOf('Shown in Google AI Overviews', 'money searches', aio == null ? '—' : `${Math.round(aio)}%`, aioD, aioD != null && aioD <= -5),
    rowOf('Google map pack', 'local searches', map == null ? '—' : `${Math.round(map)}%`, mapD, mapD != null && mapD <= -10),
    { area: 'AI assistants naming you', sub: named.sub, now: named.now, change: named.change, tone: named.tone },
    rowOf('Referring domains', 'sites linking to you', fmtNum(rd), rdD, rdD != null && rdD <= -10),
    rowOf('Spam score', 'lower is better', fmtNum(spam), spamD, spamD != null && spam >= SPAM_FAIL, { invert: true, lowerBetter: true, spamStyle: true, nowValue: spam }),
    siteHealthRow(sh),
  ];
}

function changeText(delta, { invert = false, lowerBetter = false, spamStyle = false, nowValue = null } = {}) {
  if (delta == null || delta === 0) return { text: lowerBetter ? 'no change' : '—', tone: null };
  if (typeof delta === 'number' && Math.abs(delta) < 1 && !Number.isInteger(delta)) {
    const pct = Math.round(delta * 100);
    return { text: `${pct > 0 ? '+' : ''}${pct}%`, tone: toneDelta(delta, { invert }) };
  }
  if (typeof delta !== 'number') return { text: String(delta), tone: null };
  const abs = Math.abs(delta);
  const num = Number.isInteger(abs) ? String(abs) : abs.toFixed(1);
  if (lowerBetter) {
    if (delta > 0) {
      if (spamStyle) {
        const tone = nowValue != null && Number(nowValue) >= SPAM_FAIL ? 'red' : null;
        return { text: `up ${num}`, tone };
      }
      return { text: `${num} worse`, tone: 'red' };
    }
    if (delta < 0) return { text: `${num} better`, tone: 'green' };
    return { text: 'no change', tone: null };
  }
  const signed = `${delta > 0 ? '+' : ''}${Number.isInteger(delta) ? delta : delta.toFixed(1)}`;
  return { text: signed, tone: toneDelta(delta, { invert }) };
}

function rowOf(area, sub, now, delta, isRed, opts = {}) {
  const ch = changeText(delta, opts);
  const tone = isRed ? 'red' : ch.tone;
  return { area, sub, now, change: ch.text, tone };
}

function siteHealthRow(sh) {
  const hy = sh?.hygiene || {};
  const pass = Number(hy.pass) || 0;
  const warn = Number(hy.warn) || 0;
  const fail = Number(hy.fail) || 0;
  const now = fail || warn ? `Pass ${pass} · Warn ${warn} · Fail ${fail}` : (pass ? `Pass ${pass} · Warn 0 · Fail 0` : 'all pass');
  const change = fail ? `${fail} fail` : (warn ? `${warn} warn` : '0');
  return { area: 'Site health', sub: `${hy.enabled || 35} hygiene rules`, now, change, tone: fail ? 'red' : (warn ? null : 'green') };
}

function namedCell(llm) {
  const engines = llm?.engines || {};
  const prev = llm?.engines_prev || {};
  const keys = [
    ['chat_gpt', 'ChatGPT'],
    ['gemini', 'Gemini'],
    ['perplexity', 'Perplexity'],
    ['claude', 'Claude']
  ];
  const of = engines.chat_gpt?.of || llm.prompts_total || 20;
  const line = (pair) => pair.map(([k, label]) => `${label} ${engines[k]?.named ?? '—'}`).join(' · ');
  const now = `${line(keys.slice(0, 2))}<br>${line(keys.slice(2))}`;
  const changes = [];
  let tone = null;
  for (const [k, label] of keys) {
    if (engines[k]?.named == null || prev[k]?.named == null) continue;
    const d = engines[k].named - prev[k].named;
    if (!d) continue;
    changes.push(`${label} ${d > 0 ? '▲' : '▼'}${Math.abs(d)}`);
    if (d <= -3) tone = 'red';
    else if (d > 0 && tone !== 'red') tone = 'green';
  }
  return {
    sub: `of ${of} answers`,
    now,
    change: changes.length ? changes.join(' · ') : 'no change',
    tone
  };
}

function seoRowHtml(r) {
  const nowCell = String(r.now || '').includes('<br>') ? r.now : esc(r.now);
  return `<tr>
    <td width="50%" style="width:50%;padding:8px 4px;border-top:1px solid #eef1f5;vertical-align:top;font-size:15px;${FF}">${esc(r.area)}<div style="font-size:12px;color:${GREY};">${esc(r.sub)}</div></td>
    <td width="25%" style="width:25%;padding:8px 4px;border-top:1px solid #eef1f5;vertical-align:top;font-size:17px;font-weight:700;text-align:left;${FF}">${nowCell}</td>
    <td width="25%" align="right" style="width:25%;padding:8px 4px;border-top:1px solid #eef1f5;vertical-align:top;font-size:15px;font-weight:700;color:${toneColor(r.tone)};white-space:nowrap;${FF}">${esc(r.change)}</td>
  </tr>`;
}

function section7(metrics) {
  return `${heading(7, 'SEO & AI summary')}
  ${pad(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="table-layout:fixed;width:100%;">
    <tr style="color:${GREY};font-size:12px;"><td width="50%" style="width:50%;padding:4px;">Area</td><td width="25%" style="width:25%;padding:4px;">Now</td><td width="25%" align="right" style="width:25%;padding:4px;">Change</td></tr>
    ${seoRows(metrics).map(seoRowHtml).join('')}
  </table>`)}`;
}

function reminders(metrics) {
  const card = buildRemindersCard(metrics.ops_reminders);
  if (!card?.rows?.length) return '';
  const rows = card.rows.map((r) => {
    const subTone = r.sub?.tone === 'green' ? GREEN : (r.sub?.tone === 'grey' || !r.sub?.tone ? GREY : RED);
    const sub = r.sub ? `<div style="font-size:12px;color:${subTone};">${esc(r.sub.text)}</div>` : '';
    return `<div style="padding:8px 0;border-bottom:1px solid #eef1f5;font-size:15px;${FF}"><b>${r.labelHtml || esc(r.label)}</b><div>${r.valueHtml || esc(r.value)}</div>${sub}</div>`;
  }).join('');
  return pad(`<div style="font-size:12px;font-weight:800;color:#1857c4;letter-spacing:.5px;margin-bottom:6px;${FF}">REMINDERS · DATED MANUAL STEPS</div>${rows}`);
}

function foot(metrics) {
  const gate = metrics.brief_gate;
  const failed = (gate?.failures || []).map((f) => f.id);
  const stale = (metrics.stale_refresh_steps || []).filter(Boolean);
  const names = [...new Set([...failed, ...stale])];
  const uploaded = metrics.section_g?.booking_sheet_uploaded;
  const when = uploaded ? londonDate(uploaded) : 'unknown';
  if (names.length || metrics.stale_refresh_banner) {
    const line = names.length ? `Failed: ${names.join(', ')}` : metrics.stale_refresh_banner;
    const extra = names.length && metrics.stale_refresh_banner ? ` · ${metrics.stale_refresh_banner}` : '';
    return `<tr><td style="padding:16px;font-size:15px;color:${RED};${FF}">${esc(line)}${esc(extra)}</td></tr>`;
  }
  return `<tr><td style="padding:16px;font-size:15px;color:${GREEN};${FF}">✓ All data fresh · Booking Sheet uploaded ${esc(when)}</td></tr>`;
}

export function renderSlimBriefHtml(metrics) {
  const s = metrics.sales_tab || {};
  const ac = { ...(metrics.academy || {}), ...(metrics.academy_front || {}) };
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#eef1f5;${FF}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;background:#eef1f5;"><tr><td align="center" style="padding:12px 0;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" align="center" style="width:100%;max-width:600px;background:#ffffff;">
${renderHeader(metrics)}
${heading(1, 'Headline')}
${salesTile(s)}
${ytdTile(s)}
${next90Tile(metrics.pipeline)}
${academyTile(ac)}
${aiTile(metrics.slim?.ai_visits)}
${section2(metrics)}
${section3(metrics)}
${section4(metrics.pipeline)}
${section5(s)}
${section6(metrics)}
${section7(metrics)}
${reminders(metrics)}
${foot(metrics)}
</table>
</td></tr></table>
</body></html>`;
}
