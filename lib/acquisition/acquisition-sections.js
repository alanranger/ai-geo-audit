/**
 * Acquisition — source-grouped sections (pure functions, no IO).
 *
 * The tab used to lay every channel out in one grid: "Direct/referral 7,046"
 * (GA4 sessions) next to "Google organic 5,761" (Search Console clicks), no
 * labels, same styling, same row. Both numbers were correct and they were not
 * comparable, so the layout itself was the bug — it invited a total that means
 * nothing.
 *
 * The fix is structural rather than cosmetic. Figures are grouped by the tool
 * that measured them, every tile carries its source and unit, and only the GA4
 * section claims to add up. Nothing here places two tools' numbers where they
 * could be read as summable.
 */
import { ga4AttributedView, engagementRag } from './ga4-channels.js';
import { engineLine } from './ai-picture.js';

/**
 * Badge metadata. Text badges deliberately, not brand logos: a coloured word
 * always renders (email clients, print, high-contrast modes) and carries no
 * trademark licensing question. Colours echo each product without copying its
 * mark.
 */
export const SOURCES = {
  GA4: { key: 'GA4', label: 'GA4', name: 'Google Analytics 4', unit: 'visits', colour: '#2a78d6', ink: '#ffffff' },
  GSC: { key: 'GSC', label: 'GSC', name: 'Google Search Console', unit: 'clicks', colour: '#f9ab00', ink: '#3c4043' },
  D4S: { key: 'D4S', label: 'D4S', name: 'DataForSEO', unit: 'mentions', colour: '#10a37f', ink: '#ffffff' },
  YT: { key: 'YT', label: '\u25B6 YT', name: 'YouTube API', unit: 'views', colour: '#ff0000', ink: '#ffffff' },
};

/**
 * Left-edge accent colours.
 *
 * The GA4 section varies its accent per channel so six same-unit tiles stay
 * visually separable; every other section accents with its source colour,
 * because those tiles differ by metric rather than by channel. Unmeasured
 * tiles take the neutral accent — a colour would imply a source reported
 * something.
 */
const GA4_TILE_ACCENTS = ['#378ADD', '#D4537E', '#7F77DD', '#1D9E75', '#D85A30', '#888780'];
const MUTED_ACCENT = '#2a3140';

/** GA4's channel-group names, in the tab's own vocabulary. */
const GA4_TILE_LABELS = {
  'Organic Search': 'Google organic',
  Direct: 'Direct',
  Referral: 'Referral',
  'Organic Social': 'Organic Social',
  'AI Assistant': 'AI Assistant',
};

const tile = (label, value, opts = {}) => ({
  label,
  value: value == null ? null : Number(value),
  kind: opts.kind || 'count',
  unit: opts.unit ?? null,
  sub: opts.sub ?? null,
  text: opts.text ?? null,
  engaged_pct: opts.engaged_pct ?? null,
  avg_session_seconds: opts.avg_session_seconds ?? null,
  engaged_band: opts.engaged_band ?? null,
  duration_band: opts.duration_band ?? null,
  muted: Boolean(opts.muted),
  accent: opts.accent ?? null,
  detail: opts.detail ?? null,
});

/** Stamp each tile with its accent, so the UI never has to guess a colour. */
function withAccents(tiles, sourceKey) {
  const colour = SOURCES[sourceKey]?.colour || MUTED_ACCENT;
  return tiles.map((t) => ({ ...t, accent: t.muted ? MUTED_ACCENT : colour }));
}

/**
 * Headline total — attributed GA4 sessions with bots held aside.
 *
 * Sits above the per-channel breakdown so the tab leads with one comparable
 * number (with period deltas) rather than asking the reader to infer it from
 * six channel tiles plus a reconcile footnote.
 */
export function ga4RealVisitsSection(ga4Rows) {
  const base = {
    key: 'ga4_real_visits',
    source: 'GA4',
    title: 'Real site visits',
    unit: 'visits',
    subtitle: 'Attributed GA4 sessions — Unassigned bot traffic excluded',
    tiles: [],
    checks: [],
    total: null,
    unattributed_sessions: null,
    attributed_pct: null,
    explainer: null,
  };
  if (!ga4Rows?.length) {
    return {
      ...base,
      checks: [{ id: 'no_data', level: 'error', ok: false, message: 'No GA4 channel sessions for this period.' }],
    };
  }
  const view = ga4AttributedView(ga4Rows);
  const rawExcluded = view.unattributed_sessions || 0;
  const excludedPct = view.attributed_pct == null ? null : 100 - view.attributed_pct;
  const botNote = rawExcluded
    ? `${rawExcluded.toLocaleString()} Unassigned sessions excluded${excludedPct == null ? '' : ` (${excludedPct}% of raw GA4)`}`
    : 'No Unassigned bot traffic in this period';
  return {
    ...base,
    tiles: [
      tile('Total visits', view.total_sessions, {
        unit: 'visits',
        sub: rawExcluded ? `excl. ${rawExcluded.toLocaleString()} bots` : 'visits',
        ...ga4EngageFields(view),
        accent: SOURCES.GA4.colour,
      }),
    ],
    total: view.total_sessions,
    unattributed_sessions: view.unattributed_sessions,
    attributed_pct: view.attributed_pct,
    explainer: `GA4 attributed sessions on alanranger.com. ${botNote}. Internal traffic is filtered in GA4 before data reaches this tab.`,
  };
}

function ga4EngageFields(metrics) {
  const { engaged_pct, avg_session_seconds } = metrics;
  return { engaged_pct, avg_session_seconds, ...engagementRag({ engaged_pct, avg_session_seconds }) };
}

function ga4Tiles(view) {
  const engage = (g) => ga4EngageFields(g);
  return view.tiles.map((g, i) => {
    const label = GA4_TILE_LABELS[g.name] || g.name;
    const accent = GA4_TILE_ACCENTS[i % GA4_TILE_ACCENTS.length];
    if (g.name === 'Direct') {
      return tile(label, g.sessions, { unit: 'visits', sub: 'visits · untagged', accent, ...engage(g) });
    }
    if (g.name === 'Other') {
      return tile('Other', g.sessions, {
        unit: 'visits',
        sub: `visits · ${g.groups.join(', ')}`,
        accent,
        ...engage(g),
      });
    }
    return tile(label, g.sessions, { unit: 'visits', sub: 'visits', accent, ...engage(g) });
  });
}

/**
 * GA4 sessions, the only section whose tiles are meant to be added together.
 *
 * "Other" is present so that promise holds: without it the named groups fall
 * short of the site total by whatever sits in Email / Organic Shopping / Paid
 * Search, and the reconcile tick would be a lie of a couple of dozen sessions.
 */
export function chatgptAdsSection(summary) {
  const s = summary || {};
  const unconfirmed = s.unconfirmed ? `${s.unconfirmed} purchase${s.unconfirmed === 1 ? '' : 's'} £ unconfirmed` : null;
  return {
    key: 'chatgpt_ads',
    source: 'Order confirmation',
    title: 'ChatGPT Ads (paid test)',
    fenced: true,
    footnote: `Purchases are orders captured on the confirmation page. Pounds are the Squarespace total after discount, or £ unconfirmed until that order syncs. GA4 recorded ${s.ga4_purchases == null ? '—' : s.ga4_purchases} purchase events for this source. GA4's own value is not shown.`,
    tiles: [
      tile('Visits (GA4 sessions)', s.sessions || 0, { unit: 'visits (GA4 sessions)' }),
      tile('Ad clicks (provider)', s.provider_clicks, { unit: 'ad clicks (provider)', muted: s.provider_clicks == null }),
      tile('Ad spend (provider)', s.provider_spend, { unit: '£ from the ads provider', kind: 'money', muted: s.provider_spend == null }),
      tile('Purchases', s.purchases || 0, { unit: 'revenue from Squarespace orders', detail: unconfirmed }),
      tile('Order revenue', s.revenue_gbp || 0, { unit: '£ from Squarespace orders', kind: 'money' }),
      tile('Trials', s.trials || 0, { unit: 'Academy trials' }),
      tile('Upgrades', s.upgrades || 0, { unit: `£${s.upgrade_gbp || 0} · £8.99/mo or £79/yr` }),
      tile('Cost per purchase', s.cost_per_purchase, { unit: 'provider spend ÷ purchases', kind: 'money', muted: s.cost_per_purchase == null })
    ]
  };
}

export function ga4Section(ga4Rows) {
  if (!ga4Rows?.length) {
    return {
      key: 'ga4_visits',
      source: 'GA4',
      title: 'Visits by channel',
      unit: 'visits',
      subtitle: 'one ruler, so these add up to your site total',
      tiles: [],
      checks: [{ id: 'no_data', level: 'error', ok: false, message: 'No GA4 channel sessions for this period.' }],
      total: null,
      unattributed_sessions: null,
      attributed_pct: null,
      explainer: null,
    };
  }
  const view = ga4AttributedView(ga4Rows);
  return {
    key: 'ga4_visits',
    source: 'GA4',
    title: 'Visits by channel',
    unit: 'visits',
    subtitle: 'one ruler, so these add up to your site total',
    tiles: ga4Tiles(view),
    checks: view.checks,
    total: view.total_sessions,
    tile_sum: view.tile_sum,
    reconciles: view.reconciles,
    direct_share_pct: view.direct_share_pct,
    unattributed_sessions: view.unattributed_sessions,
    attributed_pct: view.attributed_pct,
    explainer: 'GA4 counts sessions on alanranger.com. It will not match Squarespace, which counts differently again,'
      + ' and it excludes GA4\'s automated "Unassigned" bucket.',
  };
}

/**
 * Days of data actually present, which is not the same as the days requested.
 *
 * Search Console publishes three to four days behind, so a 28-day filter
 * typically holds ~25 days of clicks. Labelling that "28 days" understates the
 * daily rate and is the likeliest reason a GSC figure quoted from one window
 * fails to match the same window a few days later.
 */
export function gscCoverage(rows) {
  const dates = (rows || []).map((r) => r?.date).filter(Boolean).sort((a, b) => String(a).localeCompare(String(b)));
  if (!dates.length) return null;
  return { first_day: dates[0], last_day: dates.at(-1), days_with_data: new Set(dates).size };
}

export function gscSection(totals, coverage) {
  const clicks = totals?.clicks ?? null;
  const impressions = totals?.impressions ?? null;
  const ctr = clicks != null && impressions ? (clicks / impressions) * 100 : null;
  const span = coverage
    ? `${coverage.days_with_data} days of data (to ${coverage.last_day}) — Search Console publishes a few days behind`
    : 'all pages';
  return {
    key: 'gsc',
    source: 'GSC',
    title: 'Google Search',
    unit: 'clicks',
    subtitle: 'different tool; clicks in Google results only; do NOT add to GA4',
    fenced: true,
    coverage: coverage || null,
    tiles: withAccents([
      tile('Clicks', clicks, { unit: 'clicks', sub: span }),
      tile('Impressions', impressions, { unit: 'impr', sub: 'reach' }),
      tile('CTR', ctr, { kind: 'pct', unit: '%', sub: 'clicks / impressions' }),
    ], 'GSC'),
    explainer: null,
  };
}

/** Filled in by the API, which knows the matching GA4 organic figure. */
export function gscExplainer(gscClicks, ga4OrganicVisits) {
  if (gscClicks == null || ga4OrganicVisits == null) {
    return 'Search Console clicks and GA4 visits count different things and will not match.';
  }
  return `GSC clicks (${gscClicks.toLocaleString()}) \u2260 GA4 Google visits (${ga4OrganicVisits.toLocaleString()}):`
    + ' GSC sees only Google-Search clicks; GA4 counts every visit. Both correct.';
}

const sumMentions = (rows) => (rows || []).reduce((t, r) => t + Number(r.mentions || 0), 0);

/**
 * The citation figure comes from the newest daily snapshot; the tile value is
 * the period's monthly mention total. Two different bases, so the sub-line has
 * to say so — otherwise Google AI reads "274 mentions · cites you in 832 of
 * 832", which looks impossible and undermines every other number on the tab.
 */
function citedSub(cited, of) {
  if (cited == null) return 'mentions this period';
  if (of == null) return `latest snapshot: cites you ${cited.toLocaleString()} times`;
  return `latest snapshot: cited in ${cited.toLocaleString()} of ${of.toLocaleString()} tracked prompts`;
}

function aiTile(label, monthly, latest) {
  const mentions = sumMentions(monthly);
  const sub = citedSub(latest?.own_domain_mentions ?? null, latest?.mentions ?? null);
  return tile(label, mentions, { unit: 'mentions', sub });
}

function gotoFootnote(picture) {
  const pct = picture?.goto_residue_pct;
  const note = picture?.goto_note;
  if (note) return note;
  if (pct == null) return 'Counts may understate while Google goto links are unresolved.';
  if (pct < 2) return '';
  return `${pct.toFixed(1)}% of Google links unresolved (DFS task_get residue). Counts may understate.`;
}

function sampleTile(label, monthly, latest) {
  const base = aiTile(label, monthly, latest);
  const sub = `${base.sub || 'mentions this period'} · DataForSEO sample database, not your tracked questions`;
  return { ...base, sub };
}

function answerTile(label, engine, note) {
  if (!engine || engine.ok === false || engine.named == null) {
    return tile(label, null, { text: 'no data this week', sub: engine?.msg || 'no run this week', muted: true });
  }
  const line = engineLine(engine);
  const bits = [engine?.at ? String(engine.at).slice(0, 10) : '', engine?.cited == null ? '' : `alanranger.com cited in ${engine.cited}`, line.trend, note || ''].filter(Boolean);
  const detail = [line.sometimes, line.groups].filter(Boolean).join(' · ');
  return tile(label, null, { text: line.text, sub: bits.join(' · '), muted: !line.ok, detail: detail || null });
}

export function aiSection(llm, picture) {
  const p = picture || {};
  const engines = p.engines || {};
  return {
    key: 'ai_visibility',
    source: 'D4S',
    title: 'AI visibility',
    unit: 'mentions',
    subtitle: 'citations in AI answers; NOT visits',
    tiles: withAccents([
      answerTile('ChatGPT answers naming you', engines.chat_gpt),
      answerTile('Gemini answers naming you', engines.gemini),
      answerTile('Perplexity answers naming you', engines.perplexity),
      answerTile('Claude answers naming you', engines.claude),
      answerTile('Google AI Overviews citing you', p.google_aio, gotoFootnote(p)),
      answerTile('Google AI Mode citing you', p.google_ai_mode, gotoFootnote(p)),
      sampleTile('ChatGPT mentions (DataForSEO sample)', llm?.monthly?.chat_gpt, llm?.latest?.chat_gpt),
      sampleTile('Google AI mentions (DataForSEO sample)', llm?.monthly?.google, llm?.latest?.google),
    ], 'D4S'),
    lists: [
      { title: "Questions where AI doesn't name you", rows: p.gaps || [] },
      { title: 'Who AI names instead', rows: p.rivals || [] }
    ],
    footnote: p.breakNote || '',
    explainer: 'A mention is a citation in an AI answer, not a visit. The sample tiles are DataForSEO\'s sample database, not the locked question set. Nobody necessarily clicked.',
  };
}

/**
 * Impressions are the honest reach unit here, and they only arrive from the
 * YouTube Reporting API's first bulk report. Until then the tile says "pending"
 * rather than rendering an empty value — a blank number reads as zero reach.
 */
function youtubePendingTile(engagement) {
  const impressions = engagement?.impressions ?? null;
  const clicks = engagement?.clicks_to_site ?? null;
  if (impressions == null) {
    const sub = clicks == null
      ? 'awaiting the first YouTube Reporting API report'
      : `${clicks.toLocaleString()} clicks to site · impressions awaiting the Reporting API`;
    return tile('Impressions / clicks-to-site', null, { text: 'pending', sub, muted: true });
  }
  return tile('Impressions', impressions, {
    unit: 'impr',
    sub: clicks == null ? 'thumbnail impressions' : `${clicks.toLocaleString()} clicks to site`,
  });
}

export function youtubeSection(reach, context, engagement) {
  const tiles = [
    tile('Views (period)', reach?.unit === 'views' ? reach.value : engagement?.views ?? null, {
      unit: 'views',
      sub: 'channel reach',
    }),
    tile('Subscribers', context?.subscribers ?? null, { unit: 'subs', sub: 'lifetime' }),
    tile('Lifetime views', context?.total_views ?? null, {
      unit: 'views',
      sub: context?.total_videos == null ? 'lifetime' : `${context.total_videos} videos`,
    }),
    youtubePendingTile(engagement),
  ];
  return {
    key: 'youtube',
    source: 'YT',
    title: 'YouTube',
    unit: 'views',
    subtitle: 'channel reach; a view is not a site visit',
    tiles: withAccents(tiles, 'YT'),
    explainer: 'A YouTube view is not a site visit. Clicks-to-site is the only figure here that reaches alanranger.com.',
  };
}

/**
 * Flat rows for the detail table. Source and unit travel as their own columns,
 * so a reader sorting by value cannot end up comparing clicks with sessions
 * without seeing that is what they are doing.
 */
export function detailRows(sections) {
  const rows = [];
  for (const section of sections) {
    for (const t of section.tiles) {
      if (t.value == null) continue;
      rows.push({
        channel: t.label,
        source: section.source,
        unit: t.unit || section.unit,
        kind: t.kind,
        value: t.value,
        section: section.title,
      });
    }
  }
  return rows;
}

/** Merge prior-period values onto tiles for period-over-period deltas. */
export function attachPrevToSections(sections, prevSections) {
  const prevMap = new Map();
  for (const section of prevSections || []) {
    for (const t of section.tiles || []) {
      if (t.value == null) continue;
      prevMap.set(`${section.key}:${t.label}`, Number(t.value));
    }
  }
  return (sections || []).map((section) => ({
    ...section,
    tiles: (section.tiles || []).map((t) => ({
      ...t,
      prev: prevMap.has(`${section.key}:${t.label}`) ? prevMap.get(`${section.key}:${t.label}`) : null,
    })),
  }));
}
