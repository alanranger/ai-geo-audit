/**
 * Slim brief section 7 · Marketing & social (Q1725). Email only.
 */
import { countLabel, fmtGbp, fmtNum } from './shared.js';
import { addDays } from './slim-data.js';
import { selectAllPaged } from '../supabase-paged.js';
import { isPublishedPlacement, isFailedPlacement, isInactivePlacement } from '../marketing/delivery-status.mjs';

const FF = 'font-family:Arial,Helvetica,sans-serif';
const GREEN = '#067647';
const RED = '#b42318';
const GREY = '#667085';
const FIG = '#14201d';
const NAVY = '#0f2740';
const AMBER_BG = '#fef4e6';
const PALE_RED = '#fdecec';
const PALE_GREEN = '#eef6f2';
const DOT = {
  email: '#1d2b3a', instagram: '#c13584', facebook: '#1877f2', youtube: '#ff0000',
  linkedin: '#0a66c2', tiktok: '#111111', pinterest: '#e60023', chatgpt_ads: '#10a37f'
};
const CHANNELS = [
  ['email', 'Email'], ['chatgpt_ads', 'ChatGPT Ads'], ['facebook', 'Facebook'],
  ['pinterest', 'Pinterest'], ['instagram', 'Instagram'], ['youtube', 'YouTube'],
  ['linkedin', 'LinkedIn'], ['tiktok', 'TikTok']
];

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function pad(inner) {
  return `<tr><td style="padding:12px 16px;${FF}">${inner}</td></tr>`;
}

/** Last full Mon–Sun before asOf (Mon asOf → asOf−7 … asOf−1). */
export function marketingWeekWindow(asOfYmd) {
  return {
    from: addDays(asOfYmd, -7),
    to: addDays(asOfYmd, -1),
    prevFrom: addDays(asOfYmd, -14),
    prevTo: addDays(asOfYmd, -8)
  };
}

export function lastFullWeek(mondayOrAsOfYmd) {
  return marketingWeekWindow(mondayOrAsOfYmd);
}

export function mapMktChannel(source, medium) {
  const s = String(source || '').toLowerCase();
  const m = String(medium || '').toLowerCase();
  if (s === 'chatgpt' && (m === 'cpc' || m === 'paid')) return 'chatgpt_ads';
  if ((s === 'squarespace' || s.includes('email')) && m === 'email') return 'email';
  if (/facebook|fb\.com/.test(s)) return 'facebook';
  if (/instagram|^ig$|l\.instagram/.test(s)) return 'instagram';
  if (s.includes('pinterest')) return 'pinterest';
  if (s.includes('youtube') || s.includes('youtu.be')) return 'youtube';
  if (s.includes('linkedin')) return 'linkedin';
  if (s.includes('tiktok')) return 'tiktok';
  return null;
}

export function mapSaleChannel(src) {
  const s = String(src || '').toLowerCase();
  if (s.includes('chatgpt')) return 'chatgpt_ads';
  if (s.includes('email')) return 'email';
  if (/facebook|fb/.test(s)) return 'facebook';
  if (/instagram|^ig$/.test(s)) return 'instagram';
  if (s.includes('pinterest')) return 'pinterest';
  if (s.includes('youtube')) return 'youtube';
  if (s.includes('linkedin')) return 'linkedin';
  if (s.includes('tiktok')) return 'tiktok';
  return null;
}

export function isMktSaleSource(src) {
  return mapSaleChannel(src) != null;
}

const PLACE_CH = {
  tiktok_video: 'tiktok', pinterest_video_pin: 'pinterest', youtube_short: 'youtube',
  linkedin_feed: 'linkedin', instagram_feed: 'instagram', instagram_story: 'instagram', facebook_feed: 'facebook', facebook_story: 'facebook'
};

export function placeChannel(placement) {
  return PLACE_CH[String(placement || '')] || null;
}

/** Published in the week only when actual_at falls in the window (planned-only rows are not posts). */
export function publishedInWeek(places, ch, from, to) {
  return (places || []).filter((p) => {
    if (placeChannel(p.placement) !== ch || !isPublishedPlacement(p)) return false;
    const d = String(p.actual_at || '').slice(0, 10);
    return d >= from && d <= to;
  }).length;
}

export function adsWeekTotals(days, from, to) {
  let spend = 0;
  let clicks = 0;
  let impressions = 0;
  let n = 0;
  for (const row of days || []) {
    const d = String(row.date || '').slice(0, 10);
    if (d < from || d > to) continue;
    n += 1;
    spend += Number(row.spend) || 0;
    clicks += Number(row.clicks) || 0;
    impressions += Number(row.impressions) || 0;
  }
  return n ? { spend, clicks, impressions } : { spend: null, clicks: null, impressions: null };
}

/** Under-figure change vs last week. Percent when last week ≥ 20, else a count. Skip if last week is missing. */
export function figChange(cur, prev) {
  if (cur == null || prev == null) return { text: '', color: GREY };
  const d = cur - prev;
  if (!d) return { text: '', color: GREY };
  const better = d > 0;
  if (prev >= 20) {
    return { text: `${better ? '▲' : '▼'}${Math.round((Math.abs(d) / prev) * 100)}%`, color: better ? GREEN : RED };
  }
  return { text: `${better ? '▲' : '▼'}${fmtNum(Math.abs(d))}`, color: better ? GREEN : RED };
}

function toneDelta(cur, prev) {
  if (cur == null || prev == null) return { text: '—', color: GREY };
  if (cur === prev) return { text: 'no change', color: GREY };
  const up = cur > prev;
  return { text: `${up ? '▲' : '▼'} from ${fmtNum(prev)}`, color: up ? GREEN : RED };
}

function placementCounts(places, from, to) {
  const chs = ['tiktok', 'pinterest', 'youtube', 'linkedin', 'instagram', 'facebook'];
  return Object.fromEntries(chs.map((ch) => [ch, publishedInWeek(places, ch, from, to)]));
}

function postN(posts, places, ch, from, to, plCache = null) {
  const rows = (posts || []).filter((p) => {
    if (String(p.channel || '').toLowerCase() !== ch) return false;
    const d = String(p.posted_at || '').slice(0, 10);
    return d >= from && d <= to;
  });
  const pl = plCache || placementCounts(places, from, to);
  return Math.max(rows.length, pl[ch] || 0);
}

function sumVisits(rows, from, to) {
  const out = {};
  for (const [k] of CHANNELS) out[k] = 0;
  let total = 0;
  for (const r of rows || []) {
    const d = String(r.date || '').slice(0, 10);
    if (d < from || d > to) continue;
    const ch = mapMktChannel(r.source, r.medium);
    if (!ch) continue;
    const n = Number(r.sessions) || 0;
    out[ch] += n;
    total += n;
  }
  return { by: out, total };
}

function weekSales(txns, from, to) {
  const rows = (txns || []).filter((t) => {
    const d = String(t.txn_date || '').slice(0, 10);
    return d >= from && d <= to && Number(t.amount) > 0 && !t.is_jlr;
  });
  const mkt = rows.filter((t) => isMktSaleSource(t.booking_source));
  const bySrc = {};
  const byCh = {};
  for (const [k] of CHANNELS) byCh[k] = { n: 0, gbp: 0 };
  for (const t of rows) {
    const k = String(t.booking_source || 'Unknown').trim() || 'Unknown';
    const g = bySrc[k] || { n: 0, gbp: 0 };
    g.n += 1;
    g.gbp += Number(t.amount) || 0;
    bySrc[k] = g;
    const ch = mapSaleChannel(t.booking_source);
    if (ch) {
      byCh[ch].n += 1;
      byCh[ch].gbp += Number(t.amount) || 0;
    }
  }
  return {
    count: rows.length,
    total: rows.reduce((a, t) => a + (Number(t.amount) || 0), 0),
    mktCount: mkt.length,
    mktGbp: mkt.reduce((a, t) => a + (Number(t.amount) || 0), 0),
    bySrc,
    byCh
  };
}

export async function loadSlimMkt(sb, propertyUrl, asOfYmd) {
  const w = marketingWeekWindow(asOfYmd);
  const [ga4, tx, posts, daily, emails, places, yt, adsGa4, adsReportRow] = await Promise.all([
    selectAllPaged(
      () => sb.from('ga4_channel_sessions_daily').select('date, source, medium, sessions')
        .eq('property_url', propertyUrl).gte('date', w.prevFrom).lte('date', w.to),
      ['date', 'source', 'medium']
    ).catch(() => []),
    sb.from('booking_sheet_transactions')
      .select('txn_date, amount, booking_source, is_jlr')
      .eq('property_url', propertyUrl).gte('txn_date', w.from).lte('txn_date', w.to).limit(500)
      .then((r) => r.data || []),
    sb.from('social_posts').select('channel, posted_at, reach, impressions, likes, comments, shares, saves')
      .gte('posted_at', `${w.prevFrom}T00:00:00Z`).lte('posted_at', `${w.to}T23:59:59Z`).limit(800)
      .then((r) => r.data || []),
    sb.from('social_account_daily').select('channel, date, followers, reach, impressions, reactions, comments, shares, posts')
      .gte('date', w.prevFrom).lte('date', w.to).limit(500)
      .then((r) => r.data || []),
    sb.from('sqs_email_campaigns').select('email_id, subject, sent_on, delivered, opened, clicked, unsubscribed, message_count, campaign_key')
      .gte('sent_on', `${w.prevFrom}T00:00:00Z`).lte('sent_on', `${w.to}T23:59:59Z`).limit(80)
      .then((r) => r.data || []),
    sb.from('marketing_social_placements')
      .select('placement, stage, platform_state, provider_id, provider_url, planned_at, actual_at, evidence, assets, set_by')
      .eq('property_url', propertyUrl)
      .gte('planned_at', `${w.from}T00:00:00Z`).lte('planned_at', `${w.to}T23:59:59Z`).limit(500)
      .then((r) => r.data || []),
    sb.from('youtube_channel_stats').select('captured_date, subscribers, total_views')
      .gte('captured_date', w.prevFrom).lte('captured_date', w.to).order('captured_date', { ascending: true }).limit(40)
      .then((r) => r.data || []),
    sb.from('ga4_campaign_daily').select('date, sessions, engaged_sessions')
      .eq('property_url', propertyUrl).eq('source', 'chatgpt')
      .gte('date', w.from).lte('date', w.to).limit(200)
      .then((r) => r.data || []).catch(() => []),
    sb.from('chatgpt_ads_sync').select('report, synced_at').eq('id', 1).maybeSingle().then((r) => r.data || null).catch(() => null)
  ]);
  const curV = sumVisits(ga4, w.from, w.to);
  const prevV = sumVisits(ga4, w.prevFrom, w.prevTo);
  const sales = weekSales(tx, w.from, w.to);
  const rows = places || [];
  const planned = rows.length;
  let published = 0;
  let cancelled = 0;
  let failed = 0;
  for (const p of rows) {
    if (isFailedPlacement(p)) failed += 1;
    else if (isInactivePlacement(p)) cancelled += 1;
    else if (isPublishedPlacement(p)) published += 1;
  }
  const ga4Dates = [...new Set((ga4 || []).map((r) => String(r.date || '').slice(0, 10)).filter((d) => d >= w.from && d <= w.to))];
  const adsReport = adsReportRow?.report || adsReportRow;
  return {
    week: w, visits: curV, prevVisits: prevV, sales,
    plan: { published, planned, cancelled, failed },
    posts: posts || [], daily: daily || [], emails: emails || [], yt: yt || [],
    places: places || [],
    ga4Dates,
    adsReport,
    adsSyncedAt: adsReportRow?.synced_at || null,
    sourceChecks: true,
    ads: {
      engaged: (adsGa4 || []).some((r) => r.engaged_sessions != null)
        ? (adsGa4 || []).reduce((a, r) => a + (Number(r.engaged_sessions) || 0), 0) : null,
      ...adsWeekTotals((adsReportRow?.report?.days) ?? adsReportRow?.days, w.from, w.to)
    }
  };
}

function tile(title, value, sub, bg = '#fff') {
  return `<td style="width:33%;background:${bg};border:1px solid #e3e8e6;border-radius:10px;padding:10px;vertical-align:top;">
    <div style="font-size:12px;color:${GREY};font-weight:700;${FF}">${esc(title)}</div>
    <div style="font-size:20px;font-weight:800;color:${FIG};margin-top:4px;${FF}">${value}</div>
    <div style="font-size:12px;color:${GREY};margin-top:4px;${FF}">${sub}</div>
  </td>`;
}

function originLine(sales) {
  const pretty = (k) => /^existing/i.test(k) ? 'existing clients' : k;
  const parts = Object.entries(sales.bySrc).sort((a, b) => b[1].gbp - a[1].gbp)
    .map(([k, g]) => `${pretty(k)} (${g.n} · ${fmtGbp(g.gbp)})`);
  const joined = parts.length <= 1 ? (parts[0] || 'unknown sources')
    : parts.length === 2 ? `${parts[0]} and ${parts[1]}`
    : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
  const tail = sales.mktCount
    ? `${countLabel(sales.mktCount, 'sale', 'sales')} (${fmtGbp(sales.mktGbp)}) attributed to email, social or ads.`
    : 'None came from email, social or ads.';
  return `This week's ${countLabel(sales.count, 'sale', 'sales')} (${fmtGbp(sales.total)}) came from ${joined}. ${tail}`;
}

function channelTable(cur, prev, byCh) {
  const rows = CHANNELS.map(([k, label]) => {
    const n = cur.by[k] || 0;
    const p = prev.by[k] || 0;
    const ch = n === 0 && p === 0 ? { text: '—', color: GREY } : toneDelta(n, p);
    const gbp = byCh?.[k]?.gbp || 0;
    return { k, label, n, ch, gbp };
  }).sort((a, b) => b.n - a.n);
  const body = rows.map((r, i) => {
    const border = i < rows.length - 1 ? 'border-bottom:1px solid #eef1f5;' : '';
    const dot = DOT[r.k] || GREY;
    return `<tr>
      <td style="padding:6px 4px;${border}font-size:15px;${FF}"><span style="display:inline-block;width:8px;height:8px;border-radius:8px;background:${dot};margin-right:6px;"></span>${esc(r.label)}</td>
      <td align="right" style="padding:6px 4px;${border}font-size:15px;font-weight:700;color:${FIG};${FF}">${fmtNum(r.n)}</td>
      <td align="right" style="padding:6px 4px;${border}font-size:12px;color:${r.ch.color};${FF}">${esc(r.ch.text)}</td>
      <td align="right" style="padding:6px 4px;${border}font-size:12px;color:${FIG};${FF}">${fmtGbp(r.gbp)}</td>
    </tr>`;
  }).join('');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
    <tr style="color:${GREY};font-size:12px;"><td style="padding:4px;">Channel</td><td align="right" style="padding:4px;">Visits</td><td align="right" style="padding:4px;">vs last week</td><td align="right" style="padding:4px;">Sales £</td></tr>
    ${body}
  </table>`;
}

function missChip(text) {
  return `<span style="display:inline-block;background:#eef1f5;color:${GREY};font-size:11px;border-radius:4px;padding:1px 6px;${FF}">${esc(text)}</span>`;
}

function figValue(n) {
  return n == null ? '—' : fmtNum(n);
}

function missingFooter(labels) {
  if (!labels.length) return '';
  const text = labels.length === 1 ? `${labels[0]} not collected yet`
    : `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]} not collected yet`;
  return `<div style="margin-top:6px;">${missChip(text)}</div>`;
}

function lastDaily(daily, ch, from, to) {
  const rows = (daily || []).filter((r) => {
    const d = String(r.date || '').slice(0, 10);
    return String(r.channel || '').toLowerCase() === ch && d >= from && d <= to;
  }).sort((a, b) => String(a.date).localeCompare(String(b.date)));
  return rows[rows.length - 1] || null;
}

function postSum(posts, ch, from, to) {
  const rows = (posts || []).filter((p) => {
    if (String(p.channel || '').toLowerCase() !== ch) return false;
    if (!from) return true;
    const d = String(p.posted_at || '').slice(0, 10);
    return d >= from && d <= to;
  });
  const add = (k) => rows.reduce((a, r) => a + (r[k] == null ? 0 : Number(r[k])), 0);
  const has = (k) => rows.some((r) => r[k] != null);
  return {
    n: rows.length,
    reach: has('reach') ? add('reach') : null,
    likes: has('likes') ? add('likes') : null,
    comments: has('comments') ? add('comments') : null,
    shares: has('shares') ? add('shares') : null,
    saves: has('saves') ? add('saves') : null
  };
}

function channelCard(name, color, headerRight, followersLine, figures, footer = '', note = '') {
  const title = `<span style="display:inline-block;width:8px;height:8px;border-radius:8px;background:${color};margin-right:6px;vertical-align:middle;"></span>${esc(name)}`;
  const figs = figures.map((f) => `<td style="width:33%;padding:6px 4px;text-align:center;vertical-align:top;">
      <div style="font-size:16px;font-weight:800;color:${FIG};${FF}">${f.value}</div>
      <div style="font-size:11px;color:${GREY};${FF}">${esc(f.label)}</div>
      <div style="font-size:11px;color:${f.deltaColor || GREY};${FF}">${f.delta || ''}</div>
    </td>`).join('');
  return `<div style="border:1px solid #e3e8e6;border-left:5px solid ${color};border-radius:8px;padding:10px;margin:0 0 10px;${FF}">
    <table role="presentation" width="100%"><tr>
      <td style="font-size:15px;font-weight:800;color:${NAVY};">${title}</td>
      <td align="right" style="font-size:12px;color:${GREY};">${esc(headerRight)}</td>
    </tr></table>
    ${followersLine ? `<div style="font-size:12px;color:${GREY};margin:4px 0;">${followersLine}</div>` : ''}
    <table role="presentation" width="100%"><tr>${figs}</tr></table>
    ${footer}
    ${note ? `<div style="font-size:12px;color:${GREY};margin-top:4px;">${note}</div>` : ''}
  </div>`;
}

function inWeek(iso, from, to) {
  const d = String(iso || '').slice(0, 10);
  return d >= from && d <= to;
}

function activityCards(mkt) {
  const w = mkt.week;
  const plNow = placementCounts(mkt.places, w.from, w.to);
  const ig = postSum(mkt.posts, 'instagram', w.from, w.to);
  const fb = postSum(mkt.posts, 'facebook', w.from, w.to);
  const igP = postSum(mkt.posts, 'instagram', w.prevFrom, w.prevTo);
  const fbP = postSum(mkt.posts, 'facebook', w.prevFrom, w.prevTo);
  const emails = (mkt.emails || []).filter((e) => inWeek(e.sent_on, w.from, w.to));
  const emailN = emails.length;
  const socialN = ['instagram', 'facebook', 'tiktok', 'pinterest', 'youtube', 'linkedin']
    .reduce((a, ch) => a + postN(mkt.posts, mkt.places, ch, w.from, w.to, plNow), 0);
  const delivered = emails.reduce((a, e) => a + (Number(e.delivered) || 0), 0);
  const opened = emails.reduce((a, e) => a + (Number(e.opened) || 0), 0);
  const clicked = emails.reduce((a, e) => a + (Number(e.clicked) || 0), 0);
  const unsub = emails.reduce((a, e) => a + (Number(e.unsubscribed) || 0), 0);
  const openPct = delivered ? Math.round((opened / delivered) * 100) : null;
  const best = [...emails].sort((a, b) => (Number(b.opened) || 0) / Math.max(1, Number(b.delivered) || 1) - (Number(a.opened) || 0) / Math.max(1, Number(a.delivered) || 1))[0];
  const bestNote = best
    ? `best email of the week (${esc(best.subject || 'email')} · ${best.delivered ? Math.round((Number(best.opened) / Number(best.delivered)) * 100) : '—'}% open · ${countLabel(best.clicked, 'click', 'clicks')}) · ${countLabel(unsub, 'unsubscribe', 'unsubscribes')}`
    : '';
  const ytEnd = [...(mkt.yt || [])].filter((r) => r.captured_date <= w.to).pop();
  const ytPrev = [...(mkt.yt || [])].filter((r) => r.captured_date <= w.prevTo).pop();
  const ytViews = ytEnd && ytPrev ? Number(ytEnd.total_views) - Number(ytPrev.total_views) : null;
  const ytSubs = ytEnd?.subscribers ?? null;
  const ytSubD = ytEnd && ytPrev ? Number(ytEnd.subscribers) - Number(ytPrev.subscribers) : null;
  const igF = lastDaily(mkt.daily, 'instagram', w.from, w.to);
  const igFP = lastDaily(mkt.daily, 'instagram', w.prevFrom, w.prevTo);
  const fbF = lastDaily(mkt.daily, 'facebook', w.from, w.to);
  const liF = lastDaily(mkt.daily, 'linkedin', w.from, w.to);
  const liFP = lastDaily(mkt.daily, 'linkedin', w.prevFrom, w.prevTo);
  const followBits = [];
  for (const ch of ['instagram', 'facebook', 'linkedin', 'tiktok', 'pinterest']) {
    const cur = lastDaily(mkt.daily, ch, w.from, w.to);
    const prev = lastDaily(mkt.daily, ch, w.prevFrom, w.prevTo);
    if (cur?.followers != null && prev?.followers != null) followBits.push({ ch, d: cur.followers - prev.followers });
  }
  if (ytSubD != null) followBits.push({ ch: 'youtube', d: ytSubD });
  const newFollow = followBits.reduce((a, x) => a + x.d, 0);
  const followN = followBits.length;
  const igEng = (ig.likes || 0) + (ig.comments || 0) + (ig.shares || 0) + (ig.saves || 0);
  const igReachD = figChange(ig.reach, igP.reach);
  const igLikeD = figChange(ig.likes, igP.likes);
  const fbReachD = figChange(fb.reach, fbP.reach);
  const fbLikeD = figChange(fb.likes, fbP.likes);
  const igPosts = postN(mkt.posts, mkt.places, 'instagram', w.from, w.to, plNow);
  const fbPosts = postN(mkt.posts, mkt.places, 'facebook', w.from, w.to, plNow);
  const ytPosts = postN(mkt.posts, mkt.places, 'youtube', w.from, w.to, plNow);
  const ttPosts = postN(mkt.posts, mkt.places, 'tiktok', w.from, w.to, plNow);
  const pinPosts = postN(mkt.posts, mkt.places, 'pinterest', w.from, w.to, plNow);
  const liPosts = postN(mkt.posts, mkt.places, 'linkedin', w.from, w.to, plNow);
  const ytMiss = missingFooter([...(ytViews == null ? ['Views'] : []), 'likes', 'comments']);
  const ttMiss = missingFooter(['Views', 'likes', 'comments']);
  const pinMiss = missingFooter(['Views', 'likes', 'saves']);
  const adsSpend = mkt.ads?.spend != null ? fmtGbp(mkt.ads.spend) : '—';
  const adsLine = [
    mkt.ads?.impressions != null ? `${fmtNum(mkt.ads.impressions)} impressions` : null,
    mkt.ads?.clicks != null ? `${fmtNum(mkt.ads.clicks)} clicks` : null,
    mkt.ads?.engaged != null ? `${fmtNum(mkt.ads.engaged)} engaged` : null
  ].filter(Boolean).join(' · ');
  const cards = [
    channelCard('Squarespace email', DOT.email, countLabel(emailN, 'email', 'emails'), '', [
      { label: 'delivered', value: delivered ? fmtNum(delivered) : '—' },
      { label: 'opened', value: openPct != null ? `${openPct}%` : '—' },
      { label: 'clicks', value: clicked ? fmtNum(clicked) : '—' }
    ], '', bestNote),
    channelCard('Instagram', DOT.instagram, countLabel(igPosts, 'post', 'posts'), igF?.followers != null ? `followers ${fmtNum(igF.followers)}${igFP?.followers != null ? ` <span style="color:${GREEN}">+${fmtNum(igF.followers - igFP.followers)}</span>` : ''}` : '', [
      { label: 'reach', value: figValue(ig.reach), delta: igReachD.text, deltaColor: igReachD.color },
      { label: 'likes', value: figValue(ig.likes), delta: igLikeD.text, deltaColor: igLikeD.color },
      { label: 'comments+shares+saves', value: fmtNum((ig.comments || 0) + (ig.shares || 0) + (ig.saves || 0)) }
    ]),
    channelCard('Facebook', DOT.facebook, countLabel(fbPosts, 'post', 'posts'), fbF?.followers != null ? `followers ${fmtNum(fbF.followers)}` : '', [
      { label: 'reach', value: figValue(fb.reach), delta: fbReachD.text, deltaColor: fbReachD.color },
      { label: 'likes', value: figValue(fb.likes), delta: fbLikeD.text, deltaColor: fbLikeD.color },
      { label: 'comments+shares', value: fmtNum((fb.comments || 0) + (fb.shares || 0)) }
    ]),
    channelCard('YouTube', DOT.youtube, ytPosts ? countLabel(ytPosts, 'Short', 'Shorts') : '', ytSubs != null ? `subscribers ${fmtNum(ytSubs)}${ytSubD != null ? ` <span style="color:${GREEN}">+${fmtNum(ytSubD)}</span>` : ''}` : '', [
      { label: 'channel views', value: figValue(ytViews) },
      { label: 'likes', value: '—' },
      { label: 'comments', value: '—' }
    ], ytMiss),
    channelCard('LinkedIn', DOT.linkedin, liPosts ? countLabel(liPosts, 'post', 'posts') : '', liF?.followers != null ? `followers ${fmtNum(liF.followers)}` : '', [
      { label: 'impressions', value: figValue(liF?.impressions) },
      { label: 'reactions', value: figValue(liF?.reactions) },
      { label: 'comments', value: figValue(liF?.comments) }
    ]),
    channelCard('TikTok', DOT.tiktok, countLabel(ttPosts, 'post', 'posts'), '', [
      { label: 'views', value: '—' },
      { label: 'likes', value: '—' },
      { label: 'comments', value: '—' }
    ], ttMiss),
    channelCard('Pinterest', DOT.pinterest, countLabel(pinPosts, 'post', 'posts'), '', [
      { label: 'views', value: '—' },
      { label: 'likes', value: '—' },
      { label: 'saves', value: '—' }
    ], pinMiss),
    channelCard('ChatGPT Ads', DOT.chatgpt_ads, '', '', [
      { label: 'spend', value: adsSpend },
      { label: 'ad visits', value: fmtNum(mkt.visits.by.chatgpt_ads) },
      { label: 'sales', value: (mkt.sales.byCh?.chatgpt_ads?.gbp || 0) ? fmtGbp(mkt.sales.byCh.chatgpt_ads.gbp) : '0' }
    ], '', adsLine)
  ];
  const liImp = liF?.impressions ?? 0;
  const reach = (ig.reach || 0) + (fb.reach || 0) + (ytViews || 0) + liImp;
  const eng = igEng + (fb.likes || 0) + (fb.comments || 0) + (fb.shares || 0);
  const igFollowD = igF?.followers != null && igFP?.followers != null ? igF.followers - igFP.followers : null;
  return { cards: cards.join(''), socialN, emailN, reach, eng, newFollow, followN, ig, igFollowD };
}

function halfTile(title, value, sub, bg = '#fff') {
  return `<td width="50%" style="width:50%;padding:4px;vertical-align:top;">
    <div style="background:${bg};border:1px solid #e3e8e6;border-radius:10px;padding:10px;">
      <div style="font-size:12px;color:${GREY};font-weight:700;${FF}">${esc(title)}</div>
      <div style="font-size:20px;font-weight:800;color:${FIG};margin-top:4px;${FF}">${value}</div>
      <div style="font-size:12px;color:${GREY};margin-top:4px;${FF}">${sub}</div>
    </div>
  </td>`;
}

function summaryTiles(a) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="table-layout:fixed;">
    <tr>
      ${halfTile('Posts', `${(a.socialN).toLocaleString('en-GB')} social`, `+ ${countLabel(a.emailN, 'email', 'emails')}`, PALE_GREEN)}
      ${halfTile('Reach & views', fmtNum(a.reach), 'across all social', PALE_GREEN)}
    </tr>
    <tr>
      ${halfTile('Engagement', fmtNum(a.eng), 'likes, comments, shares, saves', PALE_GREEN)}
      ${halfTile('New followers', a.newFollow ? `+${fmtNum(a.newFollow)}` : '—', a.followN ? `across ${countLabel(a.followN, 'channel', 'channels')}` : 'not collected', PALE_GREEN)}
    </tr>
  </table>`;
}

export function renderSlimMktHtml(mkt) {
  if (!mkt || mkt.error) {
    return `<tr><td style="padding:22px 16px 8px;"><div style="border-top:1px solid #d0d5dd;padding-top:12px;color:${NAVY};font-size:17px;font-weight:800;${FF}">7 · Marketing &amp; social · this week</div></td></tr>
    ${pad(`<div style="font-size:15px;color:${GREY};">Marketing figures not available</div>`)}`;
  }
  const vCh = toneDelta(mkt.visits.total, mkt.prevVisits.total);
  const salesBg = mkt.sales.mktGbp === 0 ? PALE_RED : '#fff';
  const a = activityCards(mkt);
  const best = a.ig.reach
    ? `<div style="background:${AMBER_BG};border-radius:8px;padding:8px 10px;font-size:13px;margin:10px 0;${FF}">Best this week: Instagram · ${fmtNum(a.ig.reach)} reach · ${(a.ig.likes || 0) + (a.ig.comments || 0) + (a.ig.shares || 0) + (a.ig.saves || 0)} engagements${a.igFollowD != null ? ` · +${fmtNum(a.igFollowD)} followers` : ''}</div>`
    : '';
  const note = mkt.incomplete?.mkt ? `<div style="font-size:12px;color:${GREY};margin:0 0 8px;${FF}">Figures may be incomplete</div>` : '';
  return `<tr><td style="padding:22px 16px 8px;"><div style="border-top:1px solid #d0d5dd;padding-top:12px;color:${NAVY};font-size:17px;font-weight:800;${FF}">7 · Marketing &amp; social · this week</div></td></tr>
  ${pad(`${note}<div style="font-size:15px;font-weight:800;color:${NAVY};margin-bottom:8px;${FF}">Did it work?</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
      ${tile('Visits from marketing', fmtNum(mkt.visits.total), `<span style="color:${vCh.color}">${esc(vCh.text)}</span>`)}
      <td style="width:8px;"></td>
      ${tile('Sales from marketing', fmtGbp(mkt.sales.mktGbp), `${countLabel(mkt.sales.mktCount, 'sale', 'sales')} of ${countLabel(mkt.sales.count, 'sale', 'sales')}`, salesBg)}
      <td style="width:8px;"></td>
      ${tile('Plan delivered', `${mkt.plan.published}/${mkt.plan.planned}`, `${mkt.plan.cancelled} cancelled · ${mkt.plan.failed} failed`)}
    </tr></table>
    <div style="background:${AMBER_BG};border-radius:8px;padding:8px 10px;font-size:13px;margin:10px 0;${FF}">${esc(originLine(mkt.sales))}</div>
    <div style="font-size:15px;font-weight:700;margin:8px 0 4px;${FF}">Visits and sales by channel</div>
    ${channelTable(mkt.visits, mkt.prevVisits, mkt.sales.byCh)}
    <div style="font-size:15px;font-weight:800;color:${NAVY};margin:16px 0 8px;${FF}">Activity by channel</div>
    ${summaryTiles(a)}
    ${best}
    ${a.cards}`)}`;
}
