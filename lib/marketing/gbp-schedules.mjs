/**
 * LocalViking schedules already stored on strategy_campaign_steps (channel "Google Business - LocalViking",
 * key gpt-localviking-{id}). A schedule is never a published post.
 */
const MONTH = { january: '01', february: '02', march: '03', april: '04', may: '05', june: '06', july: '07', august: '08', september: '09', october: '10', november: '11', december: '12' };

/** Alan's bulk LocalViking calendar (display-hidden). GPT's GBP work uses channel "Google Business", not this. */
export function isLocalVikingBulk(step) {
  return String(step?.channel || '') === 'Google Business - LocalViking' || String(step?.step_key || step?.key || '').startsWith('gpt-localviking-');
}
export const isLocalVikingSchedule = isLocalVikingBulk;

/** The London clock time as an ISO instant. December is GMT; summer is BST. */
function londonClock(day, hh, mm) {
  for (const off of ['+00:00', '+01:00']) {
    const t = new Date(`${day}T${hh}:${mm}:00${off}`);
    const d = t.toLocaleDateString('en-CA', { timeZone: 'Europe/London' });
    const clock = t.toLocaleTimeString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hour12: false });
    if (d === day && clock === `${hh}:${mm}`) return t.toISOString();
  }
  return `${day}T${hh}:${mm}:00Z`;
}

/** Title, London time, provider link. A matched article title is used only when the brief says the upload was matched. */
export function gbpScheduleOf(step) {
  const brief = String(step?.brief || '');
  const when = /Publication planned \w+ (\d{1,2}) (\w+) (\d{4}) (\d{2}):(\d{2})/.exec(brief);
  const mon = when ? MONTH[when[2].toLowerCase()] : null;
  const day = mon ? `${when[3]}-${mon}-${when[1].padStart(2, '0')}` : String(step?.scheduled_day || step?.day || '').slice(0, 10);
  const featured = (step?.featured || [])[0] || {};
  const matched = /Destination \(matched upload\)/.test(brief) && !!featured.title;
  const native = String(step?.step || '').replace(/^SCHEDULED GBP:\s*/i, '').trim();
  return {
    key: step?.step_key || step?.key,
    title: matched ? featured.title : (native || featured.title || 'Google Business post'),
    day: day || null,
    at: when && mon ? londonClock(day, when[4], when[5]) : null,
    url: (/Provider schedule: (https:\S+)/.exec(brief)?.[1] || '').replace(/[),.;]+$/, '') || null,
    type: /type: (Event|Standard)/i.exec(brief)?.[1] || null,
    matched
  };
}
