import type { ScanProfile } from "./scanner.service";

type Observations = Record<string, unknown>;

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function tlsHandshakeCompleted(obs: Observations): Record<string, unknown> | null {
  const tls = asRecord(obs.tls);
  return tls && tls.available === true ? tls : null;
}

// A firewall block page or timeout says nothing about the site, so it is not a usable answer.
const BLOCK_STATUSES = new Set([403, 408, 429]);

// A usable HTTP response: no fetch error, no 5xx error page and no block page.
function httpResponse(obs: Observations): Record<string, unknown> | null {
  const http = asRecord(obs.http);
  if (!http || http.error !== undefined) return null;
  if (typeof http.statusCode !== "number" || http.statusCode >= 500) return null;
  if (BLOCK_STATUSES.has(http.statusCode)) return null;
  return http;
}

function httpsResponse(obs: Observations): Record<string, unknown> | null {
  const http = httpResponse(obs);
  const finalUrl = http?.finalUrl;
  return http && typeof finalUrl === "string" && finalUrl.toLowerCase().startsWith("https://")
    ? http
    : null;
}

function redirectAnswered(obs: Observations): boolean {
  const redirect = asRecord(obs.redirect);
  return !!redirect && !redirect.error && typeof redirect.finalUrl === "string";
}

function dnsAnswered(obs: Observations, record: "txt" | "dmarc" | "caa"): boolean {
  const dns = asRecord(obs.dns);
  const answered = asRecord(dns?.answered);
  return dns?.resolved === true && answered?.[record] === true;
}

function hostReachablePortScan(obs: Observations, profile: ScanProfile): boolean {
  if (profile !== "passive_plus_ports" || !Array.isArray(obs.openPorts)) return false;
  return tlsHandshakeCompleted(obs) !== null || httpResponse(obs) !== null;
}

const CHECKS: Record<string, (obs: Observations, profile: ScanProfile) => boolean> = {
  TLS_UNAVAILABLE: (obs) => tlsHandshakeCompleted(obs) !== null,
  TLS_WEAK_PROTOCOL: (obs) => typeof tlsHandshakeCompleted(obs)?.protocol === "string",
  TLS_UNTRUSTED_CERT: (obs) => typeof tlsHandshakeCompleted(obs)?.authorized === "boolean",
  TLS_EXPIRED: (obs) => typeof tlsHandshakeCompleted(obs)?.daysRemaining === "number",
  TLS_EXPIRING_SOON: (obs) => typeof tlsHandshakeCompleted(obs)?.daysRemaining === "number",

  NO_HTTPS_REDIRECT: (obs) => redirectAnswered(obs),
  INSECURE_REDIRECT_HOP: (obs) => redirectAnswered(obs),

  HSTS_MISSING: (obs) => httpsResponse(obs) !== null,
  HSTS_WEAK: (obs) => httpsResponse(obs) !== null,
  COOKIE_MISSING_SECURE: (obs) => httpsResponse(obs) !== null,

  CSP_MISSING: (obs) => httpResponse(obs) !== null,
  CSP_UNSAFE_DIRECTIVE: (obs) => httpResponse(obs) !== null,
  XCTO_MISSING: (obs) => httpResponse(obs) !== null,
  XFRAME_MISSING: (obs) => httpResponse(obs) !== null,
  REFERRER_POLICY_MISSING: (obs) => httpResponse(obs) !== null,
  PERMISSIONS_POLICY_MISSING: (obs) => httpResponse(obs) !== null,
  COOKIE_MISSING_HTTPONLY: (obs) => httpResponse(obs) !== null,
  COOKIE_MISSING_SAMESITE: (obs) => httpResponse(obs) !== null,
  CORS_WILDCARD_CREDENTIALS: (obs) => httpResponse(obs) !== null,
  SERVER_BANNER_LEAK: (obs) => httpResponse(obs) !== null,

  DNS_RESOLUTION_FAILED: (obs) => asRecord(obs.dns)?.resolved === true,
  SPF_MISSING: (obs) => dnsAnswered(obs, "txt"),
  DMARC_MISSING: (obs) => dnsAnswered(obs, "dmarc"),
  DMARC_POLICY_NONE: (obs) => dnsAnswered(obs, "dmarc"),
  CAA_MISSING: (obs) => dnsAnswered(obs, "caa"),

  EXPOSED_DB_PORT: hostReachablePortScan,
  EXPOSED_TELNET: hostReachablePortScan,
  EXPOSED_RDP: hostReachablePortScan,
  EXPOSED_FTP: hostReachablePortScan,
  EXPOSED_SSH: hostReachablePortScan,
};

// True only when this scan's probes really answered, so a missing finding means it is gone.
export function isScanConclusiveForFinding(
  findingType: string,
  observations: Observations,
  profile: ScanProfile
): boolean {
  const check = Object.prototype.hasOwnProperty.call(CHECKS, findingType)
    ? CHECKS[findingType]
    : undefined;
  return check ? check(observations, profile) : false;
}

// Scanner control codes this scan really checked; a scan that could not probe a control must not count as passing it.
export function checkedControlCodes(observations: Observations, profile: ScanProfile): string[] {
  const dns = asRecord(observations.dns);
  const answered = asRecord(dns?.answered);
  const codes: string[] = [];
  if (tlsHandshakeCompleted(observations)) codes.push("CTRL-ENC-TRANSIT");
  if (httpResponse(observations)) codes.push("CTRL-WEB-HARDENING");
  if (
    dns?.resolved === true &&
    answered?.txt === true &&
    answered.dmarc === true &&
    answered.caa === true
  ) {
    codes.push("CTRL-DOMAIN-DNS");
  }
  if (hostReachablePortScan(observations, profile)) codes.push("CTRL-NET-EXPOSURE");
  return codes;
}
