/**
 * Slim brief section 7 · Marketing & social (Q1725). Email only.
 */
import { fmtGbp, fmtNum } from './shared.js';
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

function toneDelta(cur, prev) {
  if (cur == null || prev == null) return { text: '—', color: GREY };
  if (cur === prev) return { text: 'no change', color: GREY };
  const up = cur > prev;
  return { text: `${up ? '▲' : '▼'} from ${fmtNum(prev)}`, color: up ? GREEN : RED };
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
  const [ga4, tx, posts, daily, emails, places, yt, adsGa4] = await Promise.all([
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
      .then((r) => r.data || []).catch(() => [])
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
  return {
    week: w, visits: curV, prevVisits: prevV, sales,
    plan: { published, planned, cancelled, failed },
    posts: posts || [], daily: daily || [], emails: emails || [], yt: yt || [],
    places: places || [],
    ads: { engaged: (adsGa4 || []).some((r) => r.engaged_sessions != null)
      ? (adsGa4 || []).reduce((a, r) => a + (Number(r.engaged_sessions) || 0), 0) : null }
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
    ? `${sales.mktCount} sale(s) (${fmtGbp(sales.mktGbp)}) attributed to email, social or ads.`
    : 'None came from email, social or ads.';
  return `This week's ${sales.count} sales (${fmtGbp(sales.total)}) came from ${joined}. ${tail}`;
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

function figOrMiss(n, label) {
  if (n == null) return { html: `— ${missChip(`${label} not collected yet`)}`, n: null };
  return { html: fmtNum(n), n };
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

function channelCard(name, color, headerRight, followersLine, figures, note = '') {
  const figs = figures.map((f) => `<td style="width:33%;padding:6px 4px;text-align:center;vertical-align:top;">
      <div style="font-size:16px;font-weight:800;color:${FIG};${FF}">${f.value}</div>
      <div style="font-size:11px;color:${GREY};${FF}">${esc(f.label)}</div>
      <div style="font-size:11px;color:${f.deltaColor || GREY};${FF}">${f.delta || ''}</div>
    </td>`).join('');
  return `<div style="border:1px solid #e3e8e6;border-left:5px solid ${color};border-radius:8px;padding:10px;margin:0 0 10px;${FF}">
    <table role="presentation" width="100%"><tr>
      <td style="font-size:15px;font-weight:800;color:${NAVY};">${esc(name)}</td>
      <td align="right" style="font-size:12px;color:${GREY};">${esc(headerRight)}</td>
    </tr></table>
    ${followersLine ? `<div style="font-size:12px;color:${GREY};margin:4px 0;">${followersLine}</div>` : ''}
    <table role="presentation" width="100%"><tr>${figs}</tr></table>
    ${note ? `<div style="font-size:12px;color:${GREY};margin-top:4px;">${note}</div>` : ''}
  </div>`;
}

function inWeek(iso, from, to) {
  const d = String(iso || '').slice(0, 10);
  return d >= from && d <= to;
}

function activityCards(mkt) {
  const w = mkt.week;
  const ig = postSum(mkt.posts, 'instagram', w.from, w.to);
  const fb = postSum(mkt.posts, 'facebook', w.from, w.to);
  const emails = (mkt.emails || []).filter((e) => inWeek(e.sent_on, w.from, w.to));
  const emailN = emails.length;
  const socialN = (mkt.posts || []).filter((p) => inWeek(p.posted_at, w.from, w.to)).length;
  const delivered = emails.reduce((a, e) => a + (Number(e.delivered) || 0), 0);
  const opened = emails.reduce((a, e) => a + (Number(e.opened) || 0), 0);
  const clicked = emails.reduce((a, e) => a + (Number(e.clicked) || 0), 0);
  const unsub = emails.reduce((a, e) => a + (Number(e.unsubscribed) || 0), 0);
  const openPct = delivered ? Math.round((opened / delivered) * 100) : null;
  const best = [...emails].sort((a, b) => (Number(b.opened) || 0) / Math.max(1, Number(b.delivered) || 1) - (Number(a.opened) || 0) / Math.max(1, Number(a.delivered) || 1))[0];
  const bestNote = best
    ? `best email of the week (${esc(best.subject || 'email')} · ${best.delivered ? Math.round((Number(best.opened) / Number(best.delivered)) * 100) : '—'}% open · ${fmtNum(best.clicked)} clicks) · ${fmtNum(unsub)} unsubscribes`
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
  const cards = [
    channelCard('Squarespace email', DOT.email, `${emailN} emails`, '', [
      { label: 'delivered', value: delivered ? fmtNum(delivered) : '—' },
      { label: 'opened', value: openPct != null ? `${openPct}%` : '—' },
      { label: 'clicks', value: clicked ? fmtNum(clicked) : '—' }
    ], bestNote),
    channelCard('Instagram', DOT.instagram, `${ig.n} posts`, igF?.followers != null ? `followers ${fmtNum(igF.followers)}${igFP?.followers != null ? ` <span style="color:${GREEN}">+${fmtNum(igF.followers - igFP.followers)}</span>` : ''}` : '', [
      { label: 'reach', value: ig.reach != null ? fmtNum(ig.reach) : '—' },
      { label: 'likes', value: ig.likes != null ? fmtNum(ig.likes) : '—' },
      { label: 'comments+shares+saves', value: fmtNum((ig.comments || 0) + (ig.shares || 0) + (ig.saves || 0)) }
    ]),
    channelCard('Facebook', DOT.facebook, `${fb.n} posts`, fbF?.followers != null ? `followers ${fmtNum(fbF.followers)}` : '', [
      { label: 'reach', value: fb.reach != null ? fmtNum(fb.reach) : '—' },
      { label: 'likes', value: fb.likes != null ? fmtNum(fb.likes) : '—' },
      { label: 'comments+shares', value: fmtNum((fb.comments || 0) + (fb.shares || 0)) }
    ]),
    channelCard('YouTube', DOT.youtube, '', ytSubs != null ? `subscribers ${fmtNum(ytSubs)}${ytSubD != null ? ` <span style="color:${GREEN}">+${fmtNum(ytSubD)}</span>` : ''}` : '', [
      { label: 'channel views', value: ytViews != null ? fmtNum(ytViews) : figOrMiss(null, 'Views').html },
      { label: 'likes', value: figOrMiss(null, 'Likes').html },
      { label: 'comments', value: figOrMiss(null, 'Comments').html }
    ]),
    channelCard('LinkedIn', DOT.linkedin, '', liF?.followers != null ? `followers ${fmtNum(liF.followers)}` : '', [
      { label: 'impressions', value: liF?.impressions != null ? fmtNum(liF.impressions) : figOrMiss(null, 'Impressions').html },
      { label: 'reactions', value: liF?.reactions != null ? fmtNum(liF.reactions) : '—' },
      { label: 'comments', value: liF?.comments != null ? fmtNum(liF.comments) : '—' }
    ]),
    channelCard('TikTok', DOT.tiktok, `${postSum(mkt.posts, 'tiktok', w.from, w.to).n} posts`, '', [
      { label: 'views', value: figOrMiss(null, 'Views').html },
      { label: 'likes', value: figOrMiss(null, 'Likes').html },
      { label: 'comments', value: figOrMiss(null, 'Comments').html }
    ]),
    channelCard('Pinterest', DOT.pinterest, `${postSum(mkt.posts, 'pinterest', w.from, w.to).n} posts`, '', [
      { label: 'views', value: figOrMiss(null, 'Views').html },
      { label: 'likes', value: figOrMiss(null, 'Likes').html },
      { label: 'saves', value: figOrMiss(null, 'Saves').html }
    ]),
    channelCard('ChatGPT Ads', DOT.chatgpt_ads, '', '', [
      { label: 'ad visits', value: fmtNum(mkt.visits.by.chatgpt_ads) },
      { label: 'engaged', value: mkt.ads?.engaged != null ? fmtNum(mkt.ads.engaged) : figOrMiss(null, 'Engaged').html },
      { label: 'sales', value: (mkt.sales.byCh?.chatgpt_ads?.gbp || 0) ? fmtGbp(mkt.sales.byCh.chatgpt_ads.gbp) : '0' }
    ])
  ];
  const reach = (ig.reach || 0) + (fb.reach || 0);
  const eng = igEng + (fb.likes || 0) + (fb.comments || 0) + (fb.shares || 0);
  const igFollowD = igF?.followers != null && igFP?.followers != null ? igF.followers - igFP.followers : null;
  return { cards: cards.join(''), socialN, emailN, reach, eng, newFollow, followN, ig, igFollowD };
}

function summaryTiles(a) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
    <tr>
      ${tile('Posts', `${a.socialN} social`, `+ ${a.emailN} emails`, PALE_GREEN)}
      <td style="width:8px;"></td>
      ${tile('Reach & views', fmtNum(a.reach), 'across all social', PALE_GREEN)}
    </tr>
    <tr><td colspan="3" style="height:8px;"></td></tr>
    <tr>
      ${tile('Engagement', fmtNum(a.eng), 'likes, comments, shares, saves', PALE_GREEN)}
      <td style="width:8px;"></td>
      ${tile('New followers', a.newFollow ? `+${fmtNum(a.newFollow)}` : '—', a.followN ? `across ${a.followN} channels` : 'not collected', PALE_GREEN)}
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
  return `<tr><td style="padding:22px 16px 8px;"><div style="border-top:1px solid #d0d5dd;padding-top:12px;color:${NAVY};font-size:17px;font-weight:800;${FF}">7 · Marketing &amp; social · this week</div></td></tr>
  ${pad(`<div style="font-size:15px;font-weight:800;color:${NAVY};margin-bottom:8px;${FF}">Did it work?</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
      ${tile('Visits from marketing', fmtNum(mkt.visits.total), `<span style="color:${vCh.color}">${esc(vCh.text)}</span>`)}
      <td style="width:8px;"></td>
      ${tile('Sales from marketing', fmtGbp(mkt.sales.mktGbp), `${mkt.sales.mktCount} of ${mkt.sales.count} sales`, salesBg)}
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
