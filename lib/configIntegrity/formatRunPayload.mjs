/**
 * Chip + table share this payload. findingCount always equals findings.length
 * so the Keyword & config chip cannot disagree with the findings table.
 */
export function formatIntegrityRunPayload(run) {
  if (!run) {
    return {
      latestRun: null,
      stats: { findingCount: 0, structuralCount: 0, advisoryCount: 0 },
      findings: [],
      chipRag: 'green'
    };
  }
  const findings = Array.isArray(run.findings) ? run.findings : [];
  const structuralCount = findings.filter((f) => [1, 4, 6].includes(Number(f.check))).length;
  const statsIn = run.stats && typeof run.stats === 'object' ? run.stats : {};
  return {
    latestRun: {
      id: run.id,
      run_at: run.run_at,
      run_source: run.run_source,
      chip_rag: run.chip_rag
    },
    stats: {
      ...statsIn,
      findingCount: findings.length,
      structuralCount,
      advisoryCount: Math.max(0, findings.length - structuralCount)
    },
    findings,
    chipRag: run.chip_rag || 'green'
  };
}
