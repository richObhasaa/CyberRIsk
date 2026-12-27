import net from "node:net";
import type { Request } from "express";

/**
 * Parses TRUST_PROXY env config into a value accepted by Express `app.set("trust proxy", ...)`.
 * Defaults to "loopback" so the local Next.js rewrite proxy can forward the browser IP safely.
 */
export function parseTrustProxy(raw: string): boolean | number | string {
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();
  if (lower === "false" || lower === "0" || lower === "") return false;
  if (lower === "true") return true;
  if (/^[1-9]\d*$/.test(trimmed)) return Number(trimmed);
  return trimmed;
}

/**
 * Normalizes IPv4-mapped IPv6 addresses (e.g. ::ffff:203.0.113.5 -> 203.0.113.5)
 * and returns a validated IP string, or null if missing/invalid.
 */
export function normalizeIp(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== "string") return null;
  let value = raw.trim();
  if (!value) return null;
  if (value.toLowerCase().startsWith("::ffff:")) {
    const mapped = value.slice(7);
    if (net.isIPv4(mapped)) value = mapped;
  }
  return net.isIP(value) !== 0 ? value : null;
}

export function getClientIp(req: Pick<Request, "ip">): string | null {
  return normalizeIp(req.ip);
}
