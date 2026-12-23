import { createFinding, type NormalizedFinding } from "../controlMap";

const MIN_HSTS_MAX_AGE = 31_536_000;
const UNSAFE_CSP_TOKENS = new Set(["*", "'unsafe-inline'", "'unsafe-eval'"]);
const CHECKED_CSP_DIRECTIVES = new Set(["default-src", "script-src"]);

function normalizeHeaders(
  headers: Record<string, string | string[] | undefined>
): Map<string, string | string[]> {
  const map = new Map<string, string | string[]>();
  for (const [key, value] of Object.entries(headers)) {
    if (value !== undefined) {
      map.set(key.toLowerCase(), value);
    }
  }
  return map;
}

function getFirstValue(
  headers: Map<string, string | string[]>,
  name: string
): string | null {
  const raw = headers.get(name.toLowerCase());
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    return trimmed ? trimmed : null;
  }
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const trimmed = item.trim();
      if (trimmed) {
        return trimmed;
      }
    }
  }
  return null;
}

function getSetCookieList(headers: Map<string, string | string[]>): string[] {
  const raw = headers.get("set-cookie");
  if (!raw) {
    return [];
  }
  if (typeof raw === "string") {
    return raw.trim() ? [raw.trim()] : [];
  }
  return raw.map((c) => c.trim()).filter(Boolean);
}

function parseCspDirectives(csp: string): Map<string, string[]> {
  const directives = new Map<string, string[]>();
  for (const part of csp.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) {
      continue;
    }
    const tokens = trimmed.split(/\s+/);
    const name = tokens[0].toLowerCase();
    const values = tokens.slice(1).map((v) => v.toLowerCase());
    if (!directives.has(name)) {
      directives.set(name, values);
    }
  }
  return directives;
}

export function evaluateHeaders(
  headers: Record<string, string | string[] | undefined>,
  finalUrl: string
): NormalizedFinding[] {
  const findings: NormalizedFinding[] = [];
  const normalized = normalizeHeaders(headers);
  const isHttps = finalUrl.toLowerCase().startsWith("https://");

  // Strict-Transport-Security (HTTPS only)
  if (isHttps) {
    const hsts = getFirstValue(normalized, "strict-transport-security");
    if (!hsts) {
      findings.push(
        createFinding(
          "HSTS_MISSING",
          "medium",
          "HTTPS response is missing the Strict-Transport-Security header.",
          { finalUrl }
        )
      );
    } else {
      const match = /max-age\s*=\s*(\d+)/i.exec(hsts);
      const maxAge = match ? Number(match[1]) : 0;
      if (!match || !Number.isFinite(maxAge) || maxAge < MIN_HSTS_MAX_AGE) {
        findings.push(
          createFinding(
            "HSTS_WEAK",
            "low",
            `HSTS max-age (${maxAge}) is below the recommended minimum of ${MIN_HSTS_MAX_AGE} seconds.`,
            { headerValue: hsts, maxAge }
          )
        );
      }
    }
  }

  // Content-Security-Policy
  const csp = getFirstValue(normalized, "content-security-policy");
  let hasFrameAncestors = false;
  if (!csp) {
    findings.push(
      createFinding(
        "CSP_MISSING",
        "medium",
        "Response is missing a Content-Security-Policy header.",
        { finalUrl }
      )
    );
  } else {
    const directives = parseCspDirectives(csp);
    hasFrameAncestors = directives.has("frame-ancestors");

    const unsafeMatches: Array<{ directive: string; tokens: string[] }> = [];
    for (const directiveName of CHECKED_CSP_DIRECTIVES) {
      const values = directives.get(directiveName);
      if (!values) {
        continue;
      }
      const bad = values.filter((v) => UNSAFE_CSP_TOKENS.has(v));
      if (bad.length > 0) {
        unsafeMatches.push({ directive: directiveName, tokens: bad });
      }
    }

    if (unsafeMatches.length > 0) {
      findings.push(
        createFinding(
          "CSP_UNSAFE_DIRECTIVE",
          "medium",
          `Content-Security-Policy contains unsafe directives: ${unsafeMatches
            .map((m) => `${m.directive} (${m.tokens.join(", ")})`)
            .join("; ")}.`,
          { unsafeMatches }
        )
      );
    }
  }

  // X-Content-Type-Options
  const xcto = getFirstValue(normalized, "x-content-type-options");
  if (!xcto || xcto.toLowerCase() !== "nosniff") {
    findings.push(
      createFinding(
        "XCTO_MISSING",
        "low",
        "Response is missing X-Content-Type-Options: nosniff.",
        { headerValue: xcto }
      )
    );
  }

  // X-Frame-Options (unless CSP defines frame-ancestors)
  const xFrameOptions = getFirstValue(normalized, "x-frame-options");
  if (!xFrameOptions && !hasFrameAncestors) {
    findings.push(
      createFinding(
        "XFRAME_MISSING",
        "low",
        "Response lacks both X-Frame-Options and a CSP frame-ancestors directive.",
        { finalUrl }
      )
    );
  }

  // Referrer-Policy
  if (!getFirstValue(normalized, "referrer-policy")) {
    findings.push(
      createFinding(
        "REFERRER_POLICY_MISSING",
        "low",
        "Response is missing the Referrer-Policy header.",
        { finalUrl }
      )
    );
  }

  // Permissions-Policy
  if (!getFirstValue(normalized, "permissions-policy")) {
    findings.push(
      createFinding(
        "PERMISSIONS_POLICY_MISSING",
        "low",
        "Response is missing the Permissions-Policy header.",
        { finalUrl }
      )
    );
  }

  // Set-Cookie flags
  const cookies = getSetCookieList(normalized);
  if (cookies.length > 0) {
    const missingSecure: string[] = [];
    const missingHttpOnly: string[] = [];
    const missingSameSite: string[] = [];

    for (const rawCookie of cookies) {
      const parts = rawCookie.split(";").map((p) => p.trim());
      const nameValue = parts[0] ?? "";
      const eqIdx = nameValue.indexOf("=");
      const cookieName = (eqIdx >= 0 ? nameValue.slice(0, eqIdx) : nameValue).trim() || "<unnamed>";
      const attrs = parts.slice(1).map((a) => a.toLowerCase());

      if (isHttps && !attrs.includes("secure")) {
        missingSecure.push(cookieName);
      }
      if (!attrs.includes("httponly")) {
        missingHttpOnly.push(cookieName);
      }
      if (!attrs.some((a) => a.startsWith("samesite="))) {
        missingSameSite.push(cookieName);
      }
    }

    if (missingSecure.length > 0) {
      findings.push(
        createFinding(
          "COOKIE_MISSING_SECURE",
          "high",
          `Cookie(s) served over HTTPS lack the Secure attribute: ${missingSecure.join(", ")}.`,
          { cookies: missingSecure }
        )
      );
    }
    if (missingHttpOnly.length > 0) {
      findings.push(
        createFinding(
          "COOKIE_MISSING_HTTPONLY",
          "medium",
          `Cookie(s) lack the HttpOnly attribute: ${missingHttpOnly.join(", ")}.`,
          { cookies: missingHttpOnly }
        )
      );
    }
    if (missingSameSite.length > 0) {
      findings.push(
        createFinding(
          "COOKIE_MISSING_SAMESITE",
          "low",
          `Cookie(s) lack a SameSite attribute: ${missingSameSite.join(", ")}.`,
          { cookies: missingSameSite }
        )
      );
    }
  }

  // CORS wildcard + credentials
  const allowOrigin = getFirstValue(normalized, "access-control-allow-origin");
  const allowCredentials = getFirstValue(normalized, "access-control-allow-credentials");
  if (allowOrigin === "*" && allowCredentials?.toLowerCase() === "true") {
    findings.push(
      createFinding(
        "CORS_WILDCARD_CREDENTIALS",
        "high",
        "Response combines Access-Control-Allow-Origin: * with Access-Control-Allow-Credentials: true.",
        { allowOrigin, allowCredentials }
      )
    );
  }

  // Server / X-Powered-By banner disclosure
  const server = getFirstValue(normalized, "server");
  const xPoweredBy = getFirstValue(normalized, "x-powered-by");
  const hasServerVersion = server !== null && /\d/.test(server);
  if (hasServerVersion || xPoweredBy !== null) {
    findings.push(
      createFinding(
        "SERVER_BANNER_LEAK",
        "low",
        "Response headers disclose server software or version information.",
        {
          server: hasServerVersion ? server : null,
          xPoweredBy,
        }
      )
    );
  }

  return findings;
}
