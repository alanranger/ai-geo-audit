/**
 * Academy-email soft opt-in (Academy Supabase academy_soft_optin).
 * Separate from Squarespace newsletter consent. Unsubscribe / suppression / bounce / complaint always wins.
 */
import { emailHash, normEmail, selectAll } from './store.mjs';

function academyEnv() {
  const url = process.env.ACADEMY_SUPABASE_URL;
  const key = process.env.ACADEMY_SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return { url, key };
}

function reasonOf(reason) {
  const s = String(reason || '').toLowerCase();
  if (s.includes('bounce')) return 'bounce';
  if (s.includes('complaint') || s.includes('spam')) return 'complaint';
  if (s.includes('unsub')) return 'unsubscribe';
  return 'suppression';
}

export async function academySoftOptinCount() {
  const env = academyEnv();
  if (!env) return null;
  const r = await fetch(`${env.url}/rest/v1/academy_soft_optin?academy_soft_optin=eq.true&select=member_id`, {
    headers: { apikey: env.key, Authorization: `Bearer ${env.key}`, Prefer: 'count=exact', Range: '0-0' }
  });
  if (!r.ok) return null;
  const total = String(r.headers.get('content-range') || '').split('/')[1];
  const n = Number(total);
  return Number.isFinite(n) ? n : 0;
}

async function patchRevoked(emails, reason) {
  const env = academyEnv();
  if (!env || !emails.length) return 0;
  const unique = [...new Set(emails.map(normEmail).filter(Boolean))];
  const now = new Date().toISOString();
  let revoked = 0;
  for (let i = 0; i < unique.length; i += 40) {
    const chunk = unique.slice(i, i + 40);
    const listed = chunk.map((e) => `"${e.replace(/"/g, '')}"`).join(',');
    const r = await fetch(`${env.url}/rest/v1/academy_soft_optin?academy_soft_optin=eq.true&email=in.(${listed})`, {
      method: 'PATCH',
      headers: {
        apikey: env.key,
        Authorization: `Bearer ${env.key}`,
        'Content-Type': 'application/json',
        Prefer: 'return=representation'
      },
      body: JSON.stringify({
        academy_soft_optin: false,
        opted_out_at: now,
        opt_out_reason: reason,
        updated_at: now
      })
    });
    if (!r.ok) continue;
    const rows = await r.json();
    revoked += Array.isArray(rows) ? rows.length : 0;
  }
  return revoked;
}

export async function revokeFromMarketing(sb) {
  const suppressed = (await selectAll(sb, 'marketing_suppression', 'email_hash, resolved_at, reason'))
    .filter((s) => !s.resolved_at);
  if (!suppressed.length) return { checked: 0, revoked: 0 };
  const byHash = new Map(suppressed.map((s) => [s.email_hash, reasonOf(s.reason)]));
  const profiles = await selectAll(sb, 'sqs_profiles', 'email');
  const byReason = new Map();
  for (const p of profiles) {
    const email = normEmail(p.email);
    if (!email) continue;
    const reason = byHash.get(emailHash(email));
    if (!reason) continue;
    if (!byReason.has(reason)) byReason.set(reason, []);
    byReason.get(reason).push(email);
  }
  let revoked = 0;
  for (const [reason, emails] of byReason) revoked += await patchRevoked(emails, reason);
  return { checked: suppressed.length, revoked };
}
