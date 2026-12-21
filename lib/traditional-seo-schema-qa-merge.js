/** Traditional SEO: merge local impl QA cache with Supabase snapshot (Q2105). */

export function qaGateRowCount(body) {
  const rows = body?.data?.qaGate?.rows;
  return Array.isArray(rows) ? rows.length : 0;
}

export function qaPayloadFreshMs(body) {
  if (!body || typeof body !== 'object') return 0;
  const c = Number(body.__cacheSavedAt || 0);
  if (Number.isFinite(c) && c > 0) return c;
  const g = Date.parse(String(body.meta?.generatedAt || body.generatedAt || ''));
  return Number.isFinite(g) ? g : 0;
}

/**
 * Pick the richest QA snapshot payload (full vs sample); row count beats mode label.
 */
export function chooseBestQaSnapshotPayload(snapMap) {
  if (!snapMap || typeof snapMap !== 'object') return null;
  let best = null;
  let bestN = 0;
  for (const mode of ['full', 'sample']) {
    const payload = snapMap[mode]?.payload;
    const n = qaGateRowCount(payload);
    if (payload && typeof payload === 'object' && n > bestN) {
      best = payload;
      bestN = n;
    }
  }
  return best;
}

/** Rows present and not an error — live snapshots often omit status:'ok'. */
export function qaPayloadUsable(body) {
  if (!body || typeof body !== 'object') return false;
  if (String(body.status || '').toLowerCase() === 'error') return false;
  return qaGateRowCount(body) > 0;
}

export function qaPayloadNeedsSupabaseFallback(qaPayload, evaluatedUrlCount) {
  const n = qaGateRowCount(qaPayload);
  const target = Math.max(0, Number(evaluatedUrlCount) || 0);
  if (!qaPayloadUsable(qaPayload)) return true;
  if (target <= 0) return false;
  if (n < target) return true;
  if (target >= 30 && n < Math.floor(target * 0.98)) return true;
  return false;
}

/**
 * Local browser QA must never beat a newer or larger server snapshot.
 * @param {function} mapKey - (url) => stable key; omit to use raw url string
 */
export function mergeSchemaQaBodies(localBody, remoteBody, mapKey = (u) => String(u || '').trim()) {
  const rowsL = Array.isArray(localBody?.data?.qaGate?.rows) ? localBody.data.qaGate.rows : [];
  const rowsR = Array.isArray(remoteBody?.data?.qaGate?.rows) ? remoteBody.data.qaGate.rows : [];
  const localOk = qaPayloadUsable(localBody);
  const remoteOk = qaPayloadUsable(remoteBody);
  const nL = rowsL.length;
  const nR = rowsR.length;
  const tL = qaPayloadFreshMs(localBody);
  const tR = qaPayloadFreshMs(remoteBody);

  if (remoteOk && nR > 0 && (nR > nL || (nR === nL && tR >= tL))) {
    return cloneQaBody(remoteBody);
  }
  if (localOk && nL > 0 && nL > nR) {
    return cloneQaBody(localBody);
  }
  if (!localOk && !remoteOk) return localBody || remoteBody || null;
  if (!localOk && remoteOk) return cloneQaBody(remoteBody);
  if (localOk && !remoteOk) return cloneQaBody(localBody);

  const smaller = nL <= nR ? rowsL : rowsR;
  const larger = nL <= nR ? rowsR : rowsL;
  const base = nL <= nR
    ? (remoteOk ? remoteBody : localBody)
    : (localOk ? localBody : remoteBody);
  const byKey = new Map();
  const put = (row) => {
    const k = mapKey(row?.url);
    if (k) byKey.set(k, row);
  };
  smaller.forEach(put);
  larger.forEach(put);
  return {
    ...base,
    status: 'ok',
    data: { ...(base.data || {}), qaGate: { ...(base.data?.qaGate || {}), rows: [...byKey.values()] } }
  };
}

function cloneQaBody(body) {
  const rows = Array.isArray(body?.data?.qaGate?.rows) ? body.data.qaGate.rows : [];
  return {
    ...body,
    status: 'ok',
    data: {
      ...(body.data || {}),
      qaGate: { ...(body.data?.qaGate || {}), rows: rows.slice() }
    }
  };
}

export function evaluationCacheOlderThanAudit(evalIso, auditIso) {
  const e = Date.parse(String(evalIso || ''));
  const a = Date.parse(String(auditIso || ''));
  if (!Number.isFinite(a)) return false;
  if (!Number.isFinite(e)) return true;
  return e < a;
}