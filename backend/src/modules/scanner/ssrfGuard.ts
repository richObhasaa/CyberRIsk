import { lookup as dnsLookup } from "node:dns/promises";
import http from "node:http";
import type { ClientRequest, IncomingMessage, RequestOptions } from "node:http";
import https from "node:https";
import net from "node:net";
import type { LookupFunction } from "node:net";
import { AppError } from "../../middleware/errorHandler";

export interface ResolvedTarget {
  url: URL;
  hostname: string;
  pinnedIp: string;
  family: 4 | 6;
}

export type DnsLookupAllFn = (
  hostname: string
) => Promise<Array<{ address: string; family: number }>>;

export interface PinnedFetchResult {
  finalUrl: string;
  statusCode: number;
  headers: Record<string, string | string[] | undefined>;
  hops: string[];
  pinnedIp: string;
}

export type PinnedRequestFn = (
  url: URL,
  options: RequestOptions & https.RequestOptions,
  callback: (res: IncomingMessage) => void
) => ClientRequest;

export interface PinnedFetchOptions {
  maxHops?: number;
  timeoutMs?: number;
  dnsLookupFn?: DnsLookupAllFn;
  requestFn?: PinnedRequestFn;
  allowedPorts?: ReadonlySet<number>;
}

export const STANDARD_WEB_PORTS: ReadonlySet<number> = new Set([80, 443, 8080, 8443]);

export function getEffectivePort(url: URL): number {
  if (url.port) {
    return Number(url.port);
  }
  return url.protocol === "https:" ? 443 : 80;
}

const DEFAULT_MAX_HOPS = 5;
const DEFAULT_TIMEOUT_MS = 5000;
const MAX_BODY_DRAIN_BYTES = 64 * 1024;
const SCANNER_USER_AGENT = "Assetra-Security-Scanner/2.0";
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const STRICT_IPV4_RE = /^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/;

const BLOCKED_IPV4_CIDRS: Array<[string, number]> = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.168.0.0", 16],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
];

const BLOCKED_IPV6_CIDRS: Array<[string, number]> = [
  ["::", 96],
  ["::", 128],
  ["::1", 128],
  ["64:ff9b::", 96],
  ["64:ff9b:1::", 48],
  ["::ffff:0:0:0", 96],
  ["2001::", 32],
  ["2002::", 16],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
];

const IPV4_MAPPED_PREFIX = 0xffffn << 32n;
const IPV4_MAPPED_MASK = ((1n << 96n) - 1n) << 32n;

function parseIpv4ToInt(ip: string): number | null {
  if (!STRICT_IPV4_RE.test(ip)) {
    return null;
  }
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null;
  }
  return (((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3]) >>> 0;
}

function parseIpv6ToBigInt(ip: string): bigint | null {
  if (!ip || ip.includes("%") || ip.includes("[") || ip.includes("]")) {
    return null;
  }
  if (net.isIPv6(ip) === false) {
    return null;
  }

  let normalized = ip.toLowerCase();

  // Convert trailing dotted-quad IPv4 (e.g. ::ffff:169.254.169.254) into two 16-bit hextets.
  const lastColon = normalized.lastIndexOf(":");
  if (lastColon !== -1 && normalized.includes(".")) {
    const tail = normalized.slice(lastColon + 1);
    const v4 = parseIpv4ToInt(tail);
    if (v4 === null) {
      return null;
    }
    const high = ((v4 >>> 16) & 0xffff).toString(16);
    const low = (v4 & 0xffff).toString(16);
    normalized = `${normalized.slice(0, lastColon + 1)}${high}:${low}`;
  }

  const halves = normalized.split("::");
  if (halves.length > 2) {
    return null;
  }

  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];

  let groups: string[];
  if (halves.length === 2) {
    const missing = 8 - (left.length + right.length);
    if (missing < 1) {
      return null;
    }
    groups = [...left, ...Array<string>(missing).fill("0"), ...right];
  } else {
    if (left.length !== 8) {
      return null;
    }
    groups = left;
  }

  let value = 0n;
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) {
      return null;
    }
    value = (value << 16n) | BigInt(parseInt(group, 16));
  }
  return value;
}

function makeIpv4Mask(prefixBits: number): number {
  return prefixBits === 0 ? 0 : (0xffffffff << (32 - prefixBits)) >>> 0;
}

const PARSED_BLOCKED_IPV4 = BLOCKED_IPV4_CIDRS.map(([base, prefix]) => {
  const baseInt = parseIpv4ToInt(base)!;
  const mask = makeIpv4Mask(prefix);
  return { network: (baseInt & mask) >>> 0, mask };
});

function makeIpv6Mask(prefixBits: number): bigint {
  return prefixBits === 0 ? 0n : (((1n << BigInt(prefixBits)) - 1n) << BigInt(128 - prefixBits));
}

const PARSED_BLOCKED_IPV6 = BLOCKED_IPV6_CIDRS.map(([base, prefix]) => {
  const baseBig = parseIpv6ToBigInt(base)!;
  const mask = makeIpv6Mask(prefix);
  return { network: baseBig & mask, mask };
});

function isBlockedIpv4Int(addr: number): boolean {
  return PARSED_BLOCKED_IPV4.some(({ network, mask }) => ((addr & mask) >>> 0) === network);
}

/**
 * Returns true if the IP is private, loopback, link-local, reserved, multicast,
 * IPv4-mapped to a blocked IPv4 address, or unparseable (fail-closed).
 */
export function isBlockedIp(ip: string): boolean {
  if (typeof ip !== "string") {
    return true;
  }
  const trimmed = ip.trim();
  if (!trimmed) {
    return true;
  }

  const v4 = parseIpv4ToInt(trimmed);
  if (v4 !== null) {
    return isBlockedIpv4Int(v4);
  }

  const v6 = parseIpv6ToBigInt(trimmed);
  if (v6 === null) {
    return true;
  }

  // Unwrap IPv4-mapped IPv6 (::ffff:0:0/96, covering both dotted and hex forms).
  if ((v6 & IPV4_MAPPED_MASK) === IPV4_MAPPED_PREFIX) {
    const embeddedV4 = Number(v6 & 0xffffffffn) >>> 0;
    return isBlockedIpv4Int(embeddedV4);
  }

  return PARSED_BLOCKED_IPV6.some(({ network, mask }) => (v6 & mask) === network);
}

const defaultDnsLookup: DnsLookupAllFn = (hostname) =>
  dnsLookup(hostname, { all: true });

function ssrfBlocked(message: string): AppError {
  return new AppError(400, "SSRF_BLOCKED", message);
}

export async function resolveAndValidateUrl(
  rawUrl: string,
  dnsLookupFn: DnsLookupAllFn = defaultDnsLookup,
  options?: { allowedPorts?: ReadonlySet<number> }
): Promise<ResolvedTarget> {
  if (typeof rawUrl !== "string" || !rawUrl.trim() || CONTROL_CHAR_RE.test(rawUrl)) {
    throw ssrfBlocked("Target URL is invalid");
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw ssrfBlocked("Target URL could not be parsed");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw ssrfBlocked("Only http and https URLs are allowed");
  }

  if (parsed.username || parsed.password) {
    throw ssrfBlocked("Embedded URL credentials are not allowed");
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!hostname) {
    throw ssrfBlocked("Target URL hostname is empty");
  }

  const assertPortAllowed = () => {
    if (options?.allowedPorts && !options.allowedPorts.has(getEffectivePort(parsed))) {
      throw new AppError(
        403,
        "PORT_REQUIRES_VERIFIED_DOMAIN",
        "Scanning non-standard ports requires a verified domain in your organization. Standard web ports (80, 443, 8080, 8443) are allowed without verification."
      );
    }
  };

  // Bracketed IPv6 literal.
  if (hostname.startsWith("[") && hostname.endsWith("]")) {
    const literal = hostname.slice(1, -1);
    if (!net.isIPv6(literal) || isBlockedIp(literal)) {
      throw ssrfBlocked("Target IP address is blocked");
    }
    assertPortAllowed();
    return { url: parsed, hostname, pinnedIp: literal, family: 6 };
  }

  // IPv4 literal (WHATWG URL already normalizes octal/hex/shorthand IPv4 to dotted quad).
  if (net.isIPv4(hostname)) {
    if (isBlockedIp(hostname)) {
      throw ssrfBlocked("Target IP address is blocked");
    }
    assertPortAllowed();
    return { url: parsed, hostname, pinnedIp: hostname, family: 4 };
  }

  assertPortAllowed();

  let records: Array<{ address: string; family: number }>;
  try {
    records = await dnsLookupFn(hostname);
  } catch {
    throw ssrfBlocked("Failed to resolve target hostname");
  }

  if (!Array.isArray(records) || records.length === 0) {
    throw ssrfBlocked("Target hostname did not resolve to any IP address");
  }

  // Reject if ANY resolved A/AAAA record is blocked or invalid.
  for (const record of records) {
    if (
      !record ||
      (record.family !== 4 && record.family !== 6) ||
      isBlockedIp(record.address)
    ) {
      throw ssrfBlocked("Target hostname resolves to a blocked IP address");
    }
  }

  const preferred = records.find((r) => r.family === 4) ?? records[0];
  return {
    url: parsed,
    hostname,
    pinnedIp: preferred.address,
    family: preferred.family === 6 ? 6 : 4,
  };
}

export function createPinnedLookup(pinnedIp: string, family: 4 | 6): LookupFunction {
  return (_hostname, options, callback) => {
    if (options && options.all) {
      callback(null, [{ address: pinnedIp, family }]);
      return;
    }
    callback(null, pinnedIp, family);
  };
}

function drainAndAbortResponse(res: IncomingMessage): Promise<void> {
  return new Promise((resolve) => {
    let bytesRead = 0;
    let settled = false;

    const finish = (destroy: boolean) => {
      if (settled) {
        return;
      }
      settled = true;
      res.removeListener("data", onData);
      res.removeListener("end", onEnd);
      res.removeListener("close", onEnd);
      res.removeListener("error", onEnd);
      if (destroy && !res.destroyed) {
        res.destroy();
      }
      resolve();
    };

    const onData = (chunk: Buffer | string) => {
      bytesRead += typeof chunk === "string" ? Buffer.byteLength(chunk) : chunk.length;
      if (bytesRead >= MAX_BODY_DRAIN_BYTES) {
        finish(true);
      }
    };

    const onEnd = () => finish(false);

    res.on("data", onData);
    res.on("end", onEnd);
    res.on("close", onEnd);
    res.on("error", onEnd);

    if (res.readableEnded || res.destroyed) {
      finish(false);
    }
  });
}

function performSingleRequest(
  target: ResolvedTarget,
  timeoutMs: number,
  requestFn?: PinnedRequestFn
): Promise<{ statusCode: number; headers: Record<string, string | string[] | undefined> }> {
  const send =
    requestFn ??
    (target.url.protocol === "https:" ? https.request : http.request);

  return new Promise((resolve, reject) => {
    let settled = false;
    let timeoutTimer: ReturnType<typeof setTimeout> | undefined;

    const clearWallClockTimer = () => {
      if (timeoutTimer !== undefined) {
        clearTimeout(timeoutTimer);
        timeoutTimer = undefined;
      }
    };

    const settleResolve = (value: {
      statusCode: number;
      headers: Record<string, string | string[] | undefined>;
    }) => {
      if (settled) return;
      settled = true;
      clearWallClockTimer();
      resolve(value);
    };
    const settleReject = (err: unknown) => {
      if (settled) return;
      settled = true;
      clearWallClockTimer();
      reject(err);
    };

    const req = send(
      target.url,
      {
        method: "GET",
        timeout: timeoutMs,
        agent: false,
        lookup: createPinnedLookup(target.pinnedIp, target.family),
        headers: {
          "User-Agent": SCANNER_USER_AGENT,
        },
      },
      (res) => {
        const statusCode = res.statusCode ?? 0;
        const headers: Record<string, string | string[] | undefined> = { ...res.headers };
        if (REDIRECT_STATUSES.has(statusCode)) {
          if (!res.destroyed) {
            res.destroy();
          }
          settleResolve({ statusCode, headers });
          return;
        }
        void drainAndAbortResponse(res).then(() => {
          settleResolve({ statusCode, headers });
        });
      }
    );

    const handleTimeout = () => {
      const err = new AppError(504, "SCAN_TIMEOUT", "Target request timed out");
      req.destroy(err);
      settleReject(err);
    };

    timeoutTimer = setTimeout(handleTimeout, timeoutMs);
    timeoutTimer.unref?.();

    req.setTimeout?.(timeoutMs, handleTimeout);

    req.on("error", (err) => {
      settleReject(err);
    });

    req.end();
  });
}

function extractLocationHeader(
  headers: Record<string, string | string[] | undefined>
): string | null {
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === "location") {
      const raw =
        typeof value === "string"
          ? value
          : Array.isArray(value) && typeof value[0] === "string"
            ? value[0]
            : null;
      if (raw === null) {
        return null;
      }
      if (CONTROL_CHAR_RE.test(raw)) {
        return raw;
      }
      const trimmed = raw.trim();
      return trimmed ? trimmed : null;
    }
  }
  return null;
}

export async function pinnedFetch(
  rawUrl: string,
  opts: PinnedFetchOptions = {}
): Promise<PinnedFetchResult> {
  const maxHops = opts.maxHops ?? DEFAULT_MAX_HOPS;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const hops: string[] = [];

  let currentUrl = rawUrl;
  let redirectsFollowed = 0;

  while (true) {
    const target = await resolveAndValidateUrl(
      currentUrl,
      opts.dnsLookupFn,
      opts.allowedPorts ? { allowedPorts: opts.allowedPorts } : undefined
    );
    hops.push(target.url.href);

    const response = await performSingleRequest(target, timeoutMs, opts.requestFn);
    const location = extractLocationHeader(response.headers);

    if (REDIRECT_STATUSES.has(response.statusCode) && location !== null) {
      if (redirectsFollowed >= maxHops) {
        throw new AppError(400, "TOO_MANY_REDIRECTS", `Exceeded maximum redirect hops (${maxHops})`);
      }

      if (CONTROL_CHAR_RE.test(location)) {
        throw ssrfBlocked("Redirect Location header contains invalid characters");
      }

      let nextUrl: string;
      try {
        nextUrl = new URL(location, target.url).href;
      } catch {
        throw ssrfBlocked("Redirect Location header is invalid");
      }

      redirectsFollowed += 1;
      currentUrl = nextUrl;
      continue;
    }

    return {
      finalUrl: target.url.href,
      statusCode: response.statusCode,
      headers: response.headers,
      hops,
      pinnedIp: target.pinnedIp,
    };
  }
}
