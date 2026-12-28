/**
 * Slim brief section 6 · SEO & AI (Q1725). Email only. Red = worse, green = better.
 */
import { fmtNum } from './shared.js';
import { websiteSubtitle } from './subtitles.js';

const FF = 'font-family:Arial,Helvetica,sans-serif';
const GREEN = '#067647';
const RED = '#b42318';
const GREY = '#667085';
const FIG = '#14201d';
const NAVY = '#0f2740';

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function pad(inner) {
  return `<tr><td style="padding:12px 16px;${FF}">${inner}</td></tr>`;
}

function subHead(title) {
  return `<div style="font-size:15px;font-weight:800;color:${NAVY};margin:10px 0 6px;${FF}">${esc(title)}</div>`;
}

function changeHtml(wow, { invert = false, zero = 'no change' } = {}) {
  if (wow?.withheld) {
    return `<span style="color:${GREY}" title="${esc(wow.note || '')}">n/c</span>`;
  }
  if (!wow || wow.delta == null) return `<span style="color:${GREY}">—</span>`;
  if (Number(wow.delta) === 0) return `<span style="color:${GREY}">${esc(zero)}</span>`;
  const worse = invert ? Number(wow.delta) > 0 : Number(wow.delta) < 0;
  return `<span style="color:${worse ? RED : GREEN};font-weight:700">${esc(wow.label || String(wow.delta))}</span>`;
}

function metricRow(label, now, changeHtmlStr, last = false, sub = '') {
  const border = last ? '' : 'border-bottom:1px solid #eef1f5;';
  const subBit = sub ? `<div style="font-size:12px;color:${GREY};">${esc(sub)}</div>` : '';
  return `<tr>
    <td width="50%" style="width:50%;padding:7px 4px;${border}font-size:15px;${FF}">${esc(label)}${subBit}</td>
    <td width="25%" style="width:25%;padding:7px 4px;${border}font-size:17px;font-weight:700;color:${FIG};${FF}">${now}</td>
    <td width="25%" align="right" style="width:25%;padding:7px 4px;${border}font-size:15px;${FF}">${changeHtmlStr}</td>
  </tr>`;
}

function dialCell(chip, bg, fg, name) {
  const flags = chip?.provisional ? ' (provisional)' : '';
  const d = chip?.wow?.delta == null ? '→0' : (Number(chip.wow.delta) === 0 ? '→0' : chip.wow.label.replace(/\s*·.*$/, ''));
  return `<td width="33%" style="width:33%;background:${bg};border-radius:8px;padding:8px;text-align:center;">
    <div style="font-size:18px;font-weight:800;color:${fg};${FF}">${esc(fmtNum(chip?.value))}</div>
    <div style="font-size:11px;color:${fg};${FF}">${esc(name)} ${esc(d)}${esc(flags)}</div>
  </td>`;
}

function websiteBlock(metrics) {
  const acq = metrics.acquisition || {};
  const rk = metrics.rankings || {};
  const auth = metrics.authority || {};
  const chips = metrics.chips || {};
  return `${subHead('The website')}
    <div style="font-size:12px;color:${GREY};margin-bottom:8px;${FF}">${esc(websiteSubtitle(acq))}</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
      ${dialCell(chips.surface_vis, '#fdf4e3', '#7a4405', 'surface vis')}
      <td style="width:6px;"></td>
      ${dialCell(chips.top_of_page, '#f3e8fb', '#6b21a8', 'top of page')}
      <td style="width:6px;"></td>
      ${dialCell(chips.brand, '#e7f0fb', '#1857c4', 'brand')}
    </tr></table>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:10px;table-layout:fixed;">
      ${metricRow('GA4 attributed visits', esc(fmtNum(acq.attributed_visits)), changeHtml(acq.attributed_wow))}
      ${metricRow('Google organic', esc(fmtNum(acq.google_organic?.value)), changeHtml(acq.google_organic?.wow))}
      ${metricRow('Direct', esc(fmtNum(acq.direct?.value)), changeHtml(acq.direct?.wow))}
      ${metricRow('Search Console clicks', esc(fmtNum(acq.gsc_clicks?.value)), changeHtml(acq.gsc_clicks?.wow))}
      ${metricRow('Keywords on page 1', `${esc(fmtNum(rk.page1))}/${esc(fmtNum(rk.tracked))}`, changeHtml(rk.wow?.page1, { zero: 'no change' }))}
      ${metricRow('Authority (E-E-A-T)', esc(fmtNum(auth.score)), changeHtml(auth.wow), true)}
    </table>
    <div style="font-size:12px;color:${GREY};margin-top:6px;${FF}">${esc(acq.bot_footer || 'Bots excluded.')} Authority = Behaviour ${esc(fmtNum(auth.behaviour))} / Ranking ${esc(fmtNum(auth.ranking))} / Backlinks ${esc(fmtNum(auth.backlinks))} / Reviews ${esc(fmtNum(auth.reviews))}.</div>`;
}

function bucketDelta(wow) {
  if (!wow || wow.delta == null || wow.pending) return '→0';
  const d = Number(wow.delta);
  if (!d) return '→0';
  return `${d > 0 ? '▲' : '▼'}${Math.abs(Math.round(d))}`;
}

function rankingBlock(metrics) {
  const rk = metrics.rankings || {};
  const buckets = rk.buckets || {};
  const cells = [
    { key: 'b1', label: '#1', bg: '#e7f6ec', fg: GREEN },
    { key: 'b2_3', label: '#2–3', bg: '#e7f6ec', fg: GREEN },
    { key: 'b4_10', label: '#4–10', bg: '#f2f4f7', fg: GREY },
    { key: 'b11_20', label: '#11–20', bg: '#fef4e6', fg: '#b45309' },
    { key: 'b21', label: '#21+', bg: '#fdecec', fg: RED }
  ].map((b) => `<td width="20%" style="width:20%;background:${b.bg};border-radius:6px;padding:6px 2px;text-align:center;">
      <div style="font-size:16px;font-weight:800;color:${b.fg};${FF}">${esc(fmtNum(buckets[b.key]))}</div>
      <div style="font-size:10px;color:${GREY};${FF}">${b.label} ${esc(bucketDelta(rk.wow?.[b.key]))}</div>
    </td>`).join('<td style="width:4px;"></td>');
  const movers = (items, color) => {
    if (!items?.length) return `<span style="color:${GREY}">none this period</span>`;
    return items.slice(0, 3).map((m) => {
      const d = Number(m.delta) || 0;
      return `${esc(m.title)} <b style="color:${color}">${d > 0 ? '+' : '−'}${fmtNum(Math.abs(d))}</b>`;
    }).join('<br>');
  };
  const pos = rk.avg_position;
  const posD = rk.wow?.avg_position?.delta;
  const posPrev = pos != null && posD != null ? Number(pos) - Number(posD) : null;
  const worse = posD != null && posD > 0;
  const posLine = pos == null
    ? ''
    : `Average position ${Number(pos).toFixed(1)}${posPrev != null ? ` (was ${posPrev.toFixed(1)})` : ''} · <span style="color:${worse ? RED : GREEN};font-weight:700">${worse ? `${Math.abs(posD).toFixed(1)} worse` : `${Math.abs(posD).toFixed(1)} better`}</span>`;
  return `${subHead(`Ranking changes · ${rk.tracked || 94} tracked keywords`)}
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${cells}</tr></table>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:10px;">
      <tr>
        <td width="50%" style="width:50%;vertical-align:top;padding-right:6px;">
          <div style="color:${GREEN};font-size:11px;font-weight:700;${FF}">▲ Biggest climbers (clicks)</div>
          <div style="font-size:12px;color:#344054;line-height:1.6;${FF}">${movers(rk.movers?.climbers, GREEN)}</div>
        </td>
        <td width="50%" style="width:50%;vertical-align:top;padding-left:6px;">
          <div style="color:${RED};font-size:11px;font-weight:700;${FF}">▼ Biggest droppers (clicks)</div>
          <div style="font-size:12px;color:#344054;line-height:1.6;${FF}">${movers(rk.movers?.droppers, RED)}</div>
        </td>
      </tr>
    </table>
    <div style="font-size:12px;color:${GREY};margin-top:6px;${FF}">${posLine}</div>`;
}

function namedBoxes(llm) {
  const engines = llm?.engines || {};
  const prev = llm?.engines_prev || {};
  const keys = [['chat_gpt', 'ChatGPT'], ['gemini', 'Gemini'], ['perplexity', 'Perplexity'], ['claude', 'Claude']];
  const cells = keys.map(([k, label]) => {
    const n = engines[k]?.named;
    const p = prev[k]?.named;
    const d = n != null && p != null ? n - p : 0;
    const delta = d ? ` ${d > 0 ? '▲' : '▼'}${Math.abs(d)}` : '';
    const color = d < 0 ? RED : FIG;
    return `<td width="25%" style="width:25%;background:#f7f9fc;border:1px solid #e3e8e6;border-radius:8px;padding:8px 4px;text-align:center;">
      <div style="font-size:16px;font-weight:800;color:${color};${FF}">${n ?? '—'}${esc(delta)}</div>
      <div style="font-size:11px;color:${GREY};${FF}">${label}</div>
    </td>`;
  }).join('<td style="width:4px;"></td>');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${cells}</tr></table>
    <div style="font-size:12px;color:${GREY};margin:4px 0 8px;${FF}">AI answers naming you, out of ${engines.chat_gpt?.of || llm?.prompts_total || 20}</div>`;
}

function aiHealthBlock(metrics) {
  const surf = metrics.surfaces || {};
  const bl = metrics.backlinks || {};
  const sh = metrics.seo_health?.hygiene || {};
  const spam = bl.spam_score;
  const spamD = bl.wow?.spam_score?.delta;
  const spamChange = spamD == null || spamD === 0
    ? `<span style="color:${GREY}">—</span>`
    : `<span style="color:${Number(spam) >= 30 ? RED : GREY};font-weight:700">up ${Math.abs(spamD)}</span>`;
  const healthNow = (Number(sh.fail) || Number(sh.warn)) ? `${fmtNum(sh.pass)} pass` : `${fmtNum(sh.pass)} pass`;
  const healthCh = `${fmtNum(sh.warn)} warn · ${fmtNum(sh.fail)} fail`;
  return `${subHead('AI & site health')}
    ${namedBoxes(metrics.llm || {})}
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="table-layout:fixed;">
      ${metricRow('Shown in Google AI Overviews', surf.ai_overview?.pct == null ? '—' : `${Math.round(surf.ai_overview.pct)}%`, changeHtml(surf.ai_overview?.wow))}
      ${metricRow('Google map pack', surf.map_pack?.pct == null ? '—' : `${Math.round(surf.map_pack.pct)}%`, changeHtml(surf.map_pack?.wow))}
      ${metricRow('Referring domains', esc(fmtNum(bl.referring_domains)), changeHtml(bl.wow?.referring_domains))}
      ${metricRow('Spam score', esc(fmtNum(spam)), spamChange, false, 'lower is better')}
      ${metricRow('Site health', esc(healthNow), `<span style="color:${sh.fail ? RED : GREY};font-weight:700;white-space:nowrap">${esc(healthCh)}</span>`, true, '35 hygiene rules')}
    </table>`;
}

export function renderSlimSeoHtml(metrics) {
  const note = metrics.brief_sources?.flags?.seo
    ? `<div style="font-size:12px;color:${GREY};margin:0 0 8px;${FF}">may be incomplete</div>`
    : '';
  return `<tr><td style="padding:22px 16px 8px;"><div style="border-top:1px solid #d0d5dd;padding-top:12px;color:${NAVY};font-size:17px;font-weight:800;${FF}">6 · SEO &amp; AI</div></td></tr>
  ${pad(`${note}${websiteBlock(metrics)}${rankingBlock(metrics)}${aiHealthBlock(metrics)}`)}`;
}
