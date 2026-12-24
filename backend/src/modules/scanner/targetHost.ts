// Host and non-default port of a scan target; null when the address cannot be parsed.
function targetHostKey(url: string | null | undefined): string | null {
  if (typeof url !== "string" || url.trim().length === 0) return null;
  try {
    const parsed = new URL(url.trim());
    const host = parsed.hostname.toLowerCase().replace(/\.+$/, "");
    return host.length > 0 ? `${host}:${parsed.port}` : null;
  } catch {
    return null;
  }
}

// An unparsable or missing address is never the same target, so callers keep findings open.
export function isSameScanTarget(
  a: string | null | undefined,
  b: string | null | undefined
): boolean {
  const keyA = targetHostKey(a);
  return keyA !== null && keyA === targetHostKey(b);
}
