import { describe, expect, it, vi } from "vitest";
import { AppError } from "../../src/middleware/errorHandler";
import { evaluateDns } from "../../src/modules/scanner/analyzers/dns.analyzer";
import { evaluateHeaders } from "../../src/modules/scanner/analyzers/header.analyzer";
import { evaluatePorts, PROBED_PORTS } from "../../src/modules/scanner/analyzers/port.analyzer";
import { evaluateRedirect } from "../../src/modules/scanner/analyzers/redirect.analyzer";
import { evaluateTls } from "../../src/modules/scanner/analyzers/tls.analyzer";
import {
  createFinding,
  FINDING_CONTROL_MAP,
  SEVERITY_WEIGHTS,
} from "../../src/modules/scanner/controlMap";
import { runPassiveScan } from "../../src/modules/scanner/scanner.service";
import type { ResolvedTarget } from "../../src/modules/scanner/ssrfGuard";

function makeTarget(href: string, pinnedIp = "93.184.216.34"): ResolvedTarget {
  const url = new URL(href);
  return {
    url,
    hostname: url.hostname.toLowerCase(),
    pinnedIp,
    family: 4,
  };
}

const CLEAN_HTTPS_HEADERS: Record<string, string | string[]> = {
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self' https://cdn.example.com; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "geolocation=(), camera=(), microphone=()",
  "Set-Cookie": ["sid=abc123; Path=/; Secure; HttpOnly; SameSite=Lax"],
  Server: "cloudflare",
};

describe("controlMap", () => {
  it("contains all canonical finding types and weights", () => {
    expect(SEVERITY_WEIGHTS).toEqual({
      critical: 30,
      high: 20,
      medium: 10,
      low: 5,
    });

    const expectedTypes = [
      "TLS_UNAVAILABLE",
      "TLS_UNTRUSTED_CERT",
      "TLS_EXPIRED",
      "TLS_EXPIRING_SOON",
      "TLS_WEAK_PROTOCOL",
      "NO_HTTPS_REDIRECT",
      "INSECURE_REDIRECT_HOP",
      "HSTS_MISSING",
      "HSTS_WEAK",
      "COOKIE_MISSING_SECURE",
      "CSP_MISSING",
      "CSP_UNSAFE_DIRECTIVE",
      "XCTO_MISSING",
      "XFRAME_MISSING",
      "REFERRER_POLICY_MISSING",
      "PERMISSIONS_POLICY_MISSING",
      "COOKIE_MISSING_HTTPONLY",
      "COOKIE_MISSING_SAMESITE",
      "CORS_WILDCARD_CREDENTIALS",
      "SERVER_BANNER_LEAK",
      "DNS_RESOLUTION_FAILED",
      "DMARC_MISSING",
      "DMARC_POLICY_NONE",
      "SPF_MISSING",
      "CAA_MISSING",
      "EXPOSED_DB_PORT",
      "EXPOSED_TELNET",
      "EXPOSED_RDP",
      "EXPOSED_FTP",
      "EXPOSED_SSH",
    ];

    for (const type of expectedTypes) {
      expect(FINDING_CONTROL_MAP[type]).toBeDefined();
    }
    expect(() => createFinding("DOES_NOT_EXIST", "low", "nope")).toThrow();
  });
});

describe("evaluateTls", () => {
  it("returns [] for TLSv1.3 and TLSv1.2 when authorized with 120d remaining", () => {
    expect(
      evaluateTls({
        available: true,
        protocol: "TLSv1.3",
        authorized: true,
        daysRemaining: 120,
      })
    ).toEqual([]);

    expect(
      evaluateTls({
        available: true,
        protocol: "TLSv1.2",
        authorized: true,
        daysRemaining: 120,
      })
    ).toEqual([]);
  });

  it("flags TLSv1 as critical and TLSv1.1 as high TLS_WEAK_PROTOCOL", () => {
    const tls1Findings = evaluateTls({
      available: true,
      protocol: "TLSv1",
      authorized: true,
      daysRemaining: 120,
    });
    expect(tls1Findings).toHaveLength(1);
    expect(tls1Findings[0]).toMatchObject({
      findingType: "TLS_WEAK_PROTOCOL",
      controlCode: "CTRL-ENC-TRANSIT",
      severity: "critical",
    });

    const tls11Findings = evaluateTls({
      available: true,
      protocol: "TLSv1.1",
      authorized: true,
      daysRemaining: 120,
    });
    expect(tls11Findings).toHaveLength(1);
    expect(tls11Findings[0]).toMatchObject({
      findingType: "TLS_WEAK_PROTOCOL",
      controlCode: "CTRL-ENC-TRANSIT",
      severity: "high",
    });
  });

  it("flags SSLv3 as critical TLS_WEAK_PROTOCOL", () => {
    const findings = evaluateTls({
      available: true,
      protocol: "SSLv3",
      authorized: true,
      daysRemaining: 120,
    });
    expect(findings[0]).toMatchObject({
      findingType: "TLS_WEAK_PROTOCOL",
      severity: "critical",
    });
  });

  it("flags expiring soon (<30d) as medium and expired (<0d) as critical", () => {
    const expiring = evaluateTls({
      available: true,
      protocol: "TLSv1.3",
      authorized: true,
      daysRemaining: 12,
    });
    expect(expiring).toHaveLength(1);
    expect(expiring[0]).toMatchObject({
      findingType: "TLS_EXPIRING_SOON",
      controlCode: "CTRL-ENC-TRANSIT",
      severity: "medium",
    });

    const expired = evaluateTls({
      available: true,
      protocol: "TLSv1.3",
      authorized: true,
      daysRemaining: -1,
    });
    expect(expired).toHaveLength(1);
    expect(expired[0]).toMatchObject({
      findingType: "TLS_EXPIRED",
      controlCode: "CTRL-ENC-TRANSIT",
      severity: "critical",
    });
  });

  it("flags unavailable TLS and untrusted certs as high", () => {
    const unavail = evaluateTls({ available: false, error: "ECONNREFUSED" });
    expect(unavail).toHaveLength(1);
    expect(unavail[0]).toMatchObject({
      findingType: "TLS_UNAVAILABLE",
      severity: "high",
    });

    const untrusted = evaluateTls({
      available: true,
      protocol: "TLSv1.3",
      authorized: false,
      authorizationError: "SELF_SIGNED_CERT_IN_CHAIN",
      daysRemaining: 90,
    });
    expect(untrusted).toHaveLength(1);
    expect(untrusted[0]).toMatchObject({
      findingType: "TLS_UNTRUSTED_CERT",
      severity: "high",
    });
  });
});

describe("evaluateRedirect", () => {
  it("emits NO_HTTPS_REDIRECT (high) when forced HTTP probe stays on http://", () => {
    const findings = evaluateRedirect({
      httpProbedUrl: "http://example.com/",
      finalUrl: "http://example.com/",
      hops: ["http://example.com/"],
      statusCode: 200,
    });

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      findingType: "NO_HTTPS_REDIRECT",
      controlCode: "CTRL-ENC-TRANSIT",
      severity: "high",
    });
  });

  it("emits INSECURE_REDIRECT_HOP (medium) when an https hop downgrades to http", () => {
    const findings = evaluateRedirect({
      httpProbedUrl: "http://example.com/",
      finalUrl: "https://example.com/home",
      hops: [
        "http://example.com/",
        "https://example.com/login",
        "http://example.com/legacy",
        "https://example.com/home",
      ],
      statusCode: 200,
    });

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      findingType: "INSECURE_REDIRECT_HOP",
      controlCode: "CTRL-ENC-TRANSIT",
      severity: "medium",
    });
  });

  it("returns [] when HTTP redirects cleanly to HTTPS", () => {
    const findings = evaluateRedirect({
      httpProbedUrl: "http://example.com/",
      finalUrl: "https://example.com/",
      hops: ["http://example.com/", "https://example.com/"],
      statusCode: 200,
    });
    expect(findings).toEqual([]);
  });
});

describe("evaluateHeaders", () => {
  it("returns [] on a cleanly hardened HTTPS response (and ignores style-src unsafe-inline)", () => {
    expect(evaluateHeaders(CLEAN_HTTPS_HEADERS, "https://example.com/")).toEqual([]);
  });

  it("catches COOKIE_MISSING_SECURE, CORS_WILDCARD_CREDENTIALS, CSP script-src unsafe-inline, and SERVER_BANNER_LEAK", () => {
    const findings = evaluateHeaders(
      {
        "strict-transport-security": "max-age=31536000; includeSubDomains",
        "content-security-policy":
          "default-src 'self'; script-src 'self' 'unsafe-inline'; frame-ancestors 'self'",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
        "permissions-policy": "geolocation=()",
        "set-cookie": [
          "session=1; HttpOnly; SameSite=Lax",
          "prefs=2; Secure; HttpOnly; SameSite=Lax",
        ],
        "access-control-allow-origin": "*",
        "access-control-allow-credentials": "true",
        server: "nginx/1.24.0",
      },
      "https://example.com/"
    );

    const byType = new Map(findings.map((f) => [f.findingType, f]));
    expect(byType.get("COOKIE_MISSING_SECURE")).toMatchObject({
      severity: "high",
      controlCode: "CTRL-ENC-TRANSIT",
      evidenceDetail: { cookies: ["session"] },
    });
    expect(byType.get("CORS_WILDCARD_CREDENTIALS")).toMatchObject({
      severity: "high",
      controlCode: "CTRL-WEB-HARDENING",
    });
    expect(byType.get("CSP_UNSAFE_DIRECTIVE")).toMatchObject({
      severity: "medium",
      controlCode: "CTRL-WEB-HARDENING",
    });
    expect(byType.get("SERVER_BANNER_LEAK")).toMatchObject({
      severity: "low",
      controlCode: "CTRL-WEB-HARDENING",
    });
    expect(byType.has("XFRAME_MISSING")).toBe(false);
  });

  it("flags HSTS_WEAK, missing HttpOnly/SameSite, XFRAME_MISSING, and X-Powered-By banner", () => {
    const findings = evaluateHeaders(
      {
        "strict-transport-security": "max-age=300",
        "content-security-policy": "default-src 'self'",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
        "permissions-policy": "geolocation=()",
        "set-cookie": "sid=abc; Secure",
        "x-powered-by": "Express",
      },
      "https://example.com/"
    );

    const types = findings.map((f) => f.findingType);
    expect(types).toContain("HSTS_WEAK");
    expect(types).toContain("XFRAME_MISSING");
    expect(types).toContain("COOKIE_MISSING_HTTPONLY");
    expect(types).toContain("COOKIE_MISSING_SAMESITE");
    expect(types).toContain("SERVER_BANNER_LEAK");
    expect(types).not.toContain("COOKIE_MISSING_SECURE");
  });
});

describe("evaluateDns", () => {
  it("catches SPF_MISSING, DMARC_MISSING, and CAA_MISSING", () => {
    const findings = evaluateDns({
      resolved: true,
      txtRecords: ["google-site-verification=abc"],
      dmarcRecords: [],
      caaRecords: [],
    });

    const byType = new Map(findings.map((f) => [f.findingType, f]));
    expect(byType.get("SPF_MISSING")).toMatchObject({
      severity: "medium",
      controlCode: "CTRL-DOMAIN-DNS",
    });
    expect(byType.get("DMARC_MISSING")).toMatchObject({
      severity: "medium",
      controlCode: "CTRL-DOMAIN-DNS",
    });
    expect(byType.get("CAA_MISSING")).toMatchObject({
      severity: "low",
      controlCode: "CTRL-DOMAIN-DNS",
    });
  });

  it("catches DMARC_POLICY_NONE when p=none is configured", () => {
    const findings = evaluateDns({
      resolved: true,
      txtRecords: ["v=spf1 -all"],
      dmarcRecords: ["v=DMARC1; p=none; rua=mailto:dmarc@example.com"],
      caaRecords: [{ critical: 0, issue: "letsencrypt.org" }],
    });

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      findingType: "DMARC_POLICY_NONE",
      controlCode: "CTRL-DOMAIN-DNS",
      severity: "low",
    });
  });

  it("catches DNS_RESOLUTION_FAILED when unresolved", () => {
    const findings = evaluateDns({
      resolved: false,
      txtRecords: [],
      dmarcRecords: [],
      caaRecords: [],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      findingType: "DNS_RESOLUTION_FAILED",
      severity: "high",
    });
  });
});

describe("evaluatePorts", () => {
  it("exports the exact required port list", () => {
    expect(PROBED_PORTS).toEqual([21, 22, 23, 3306, 5432, 6379, 27017, 3389]);
  });

  it("maps DB ports, Telnet, RDP, FTP, and SSH with exact severities", () => {
    const findings = evaluatePorts([3306, 5432, 23, 3389, 21, 22]);
    expect(findings).toHaveLength(6);

    const dbFindings = findings.filter((f) => f.findingType === "EXPOSED_DB_PORT");
    expect(dbFindings).toHaveLength(2);
    for (const db of dbFindings) {
      expect(db.severity).toBe("critical");
      expect(db.controlCode).toBe("CTRL-NET-EXPOSURE");
    }

    expect(findings.find((f) => f.findingType === "EXPOSED_TELNET")?.severity).toBe(
      "critical"
    );
    expect(findings.find((f) => f.findingType === "EXPOSED_RDP")?.severity).toBe("high");
    expect(findings.find((f) => f.findingType === "EXPOSED_FTP")?.severity).toBe("high");
    expect(findings.find((f) => f.findingType === "EXPOSED_SSH")?.severity).toBe("medium");
  });
});

describe("runPassiveScan", () => {
  it("NEVER calls probeExposedPorts when profile is passive_only", async () => {
    const portSpy = vi.fn().mockResolvedValue([3306, 23]);
    const redirectSpy = vi.fn().mockResolvedValue({
      httpProbedUrl: "http://example.com/",
      finalUrl: "https://example.com/",
      hops: ["http://example.com/", "https://example.com/"],
      statusCode: 200,
    });

    const result = await runPassiveScan({
      targetUrl: "https://example.com/",
      profile: "passive_only",
      deps: {
        resolveTarget: vi.fn().mockResolvedValue(makeTarget("https://example.com/")),
        fetchTarget: vi.fn().mockResolvedValue({
          finalUrl: "https://example.com/",
          statusCode: 200,
          headers: CLEAN_HTTPS_HEADERS,
          hops: ["https://example.com/"],
          pinnedIp: "93.184.216.34",
        }),
        probeTls: vi.fn().mockResolvedValue({
          available: true,
          protocol: "TLSv1.3",
          authorized: true,
          daysRemaining: 120,
        }),
        probeHttpRedirect: redirectSpy,
        probeDnsHygiene: vi.fn().mockResolvedValue({
          resolved: true,
          txtRecords: ["v=spf1 -all"],
          dmarcRecords: ["v=DMARC1; p=reject"],
          caaRecords: [{ critical: 0, issue: "letsencrypt.org" }],
        }),
        probeExposedPorts: portSpy,
      },
    });

    expect(portSpy).not.toHaveBeenCalled();
    expect(redirectSpy).toHaveBeenCalledTimes(1);
    expect(result.score).toBe(100);
    expect(result.findings).toEqual([]);
    expect(result.summaryCounts).toEqual({ critical: 0, high: 0, medium: 0, low: 0 });
    expect(result.scanProfile).toBe("passive_only");
    expect(result.resolvedIp).toBe("93.184.216.34");
  });

  it("calls probeExposedPorts for passive_plus_ports and deducts score accurately", async () => {
    const portSpy = vi.fn().mockResolvedValue([3306, 22]);

    const result = await runPassiveScan({
      targetUrl: "https://example.com/",
      profile: "passive_plus_ports",
      deps: {
        resolveTarget: vi.fn().mockResolvedValue(makeTarget("https://example.com/")),
        fetchTarget: vi.fn().mockResolvedValue({
          finalUrl: "https://example.com/",
          statusCode: 200,
          headers: CLEAN_HTTPS_HEADERS,
          hops: ["https://example.com/"],
          pinnedIp: "93.184.216.34",
        }),
        probeTls: vi.fn().mockResolvedValue({
          available: true,
          protocol: "TLSv1.2",
          authorized: true,
          daysRemaining: 120,
        }),
        probeHttpRedirect: vi.fn().mockResolvedValue({
          httpProbedUrl: "http://example.com/",
          finalUrl: "http://example.com/",
          hops: ["http://example.com/"],
          statusCode: 200,
        }),
        probeDnsHygiene: vi.fn().mockResolvedValue({
          resolved: true,
          txtRecords: ["v=spf1 -all"],
          dmarcRecords: ["v=DMARC1; p=reject"],
          caaRecords: [{ critical: 0, issue: "letsencrypt.org" }],
        }),
        probeExposedPorts: portSpy,
      },
    });

    expect(portSpy).toHaveBeenCalledWith("93.184.216.34", 2000);
    // NO_HTTPS_REDIRECT (high: 20) + EXPOSED_DB_PORT (critical: 30) + EXPOSED_SSH (medium: 10) = 60
    expect(result.score).toBe(40);
    expect(result.summaryCounts).toEqual({ critical: 1, high: 1, medium: 1, low: 0 });
  });

  it("skips DNS hygiene lookups and emits zero DNS findings for IP literals", async () => {
    for (const [href, ip, family] of [
      ["https://93.184.216.34/", "93.184.216.34", 4 as const],
      [
        "https://[2606:2800:220:1:248:1893:25c8:1946]/",
        "2606:2800:220:1:248:1893:25c8:1946",
        6 as const,
      ],
    ] as const) {
      const dnsSpy = vi.fn();
      const url = new URL(href);
      const result = await runPassiveScan({
        targetUrl: href,
        profile: "passive_only",
        deps: {
          resolveTarget: vi.fn().mockResolvedValue({
            url,
            hostname: url.hostname.toLowerCase(),
            pinnedIp: ip,
            family,
          }),
          fetchTarget: vi.fn().mockResolvedValue({
            finalUrl: href,
            statusCode: 200,
            headers: CLEAN_HTTPS_HEADERS,
            hops: [href],
            pinnedIp: ip,
          }),
          probeTls: vi.fn().mockResolvedValue({
            available: true,
            protocol: "TLSv1.3",
            authorized: true,
            daysRemaining: 120,
          }),
          probeHttpRedirect: vi.fn().mockResolvedValue({
            httpProbedUrl: `http://${url.hostname}/`,
            finalUrl: href,
            hops: [`http://${url.hostname}/`, href],
            statusCode: 200,
          }),
          probeDnsHygiene: dnsSpy,
        },
      });

      expect(dnsSpy).not.toHaveBeenCalled();
      expect(result.findings.filter((f) => f.controlCode === "CTRL-DOMAIN-DNS")).toEqual([]);
      expect(result.observations.dns).toEqual({ skipped: true, reason: "ip_literal" });
    }
  });

  it("throws SSRF_BLOCKED immediately without invoking any probes", async () => {
    const fetchSpy = vi.fn();
    const portSpy = vi.fn();

    await expect(
      runPassiveScan({
        targetUrl: "http://127.0.0.1/",
        profile: "passive_plus_ports",
        deps: {
          resolveTarget: vi
            .fn()
            .mockRejectedValue(
              new AppError(400, "SSRF_BLOCKED", "Target IP address is blocked")
            ),
          fetchTarget: fetchSpy,
          probeExposedPorts: portSpy,
        },
      })
    ).rejects.toMatchObject({ statusCode: 400, code: "SSRF_BLOCKED" });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(portSpy).not.toHaveBeenCalled();
  });
});
