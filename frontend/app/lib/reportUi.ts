export function toNum(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function fmtNum(value: unknown, digits = 2): string {
  const n = toNum(value);
  return n === null ? "n/a" : n.toFixed(digits);
}

export const MATURITY_SCALE_MAX = 5;

export function auditorNotes(row: {
  auditor_override_reason: string | null;
  auditor_comment: string | null;
}): string {
  const reason = row.auditor_override_reason?.trim();
  const comment = row.auditor_comment?.trim();
  if (reason && comment) return `${reason}\n\nAuditor comment: ${comment}`;
  return reason || comment || "-";
}
