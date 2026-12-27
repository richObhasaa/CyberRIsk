import net from "node:net";
import type { FindingSeverity } from "../../engine/scan.diff";
import { AppError } from "../../middleware/errorHandler";
import {
  evaluateDns,
  probeDnsHygiene,
  type DnsObservation,
} from "./analyzers/dns.analyzer";
import { evaluateHeaders } from "./analyzers/header.analyzer";
import { evaluatePorts, probeExposedPorts } from "./analyzers/port.analyzer";
import {
  evaluateRedirect,
  probeHttpRedirect,
  type RedirectObservation,
} from "./analyzers/redirect.analyzer";
import {
  evaluateTls,
  probeTls,
  type TlsObservation,
} from "./analyzers/tls.analyzer";
import { SEVERITY_WEIGHTS, type NormalizedFinding } from "./controlMap";
import {
  pinnedFetch,
  resolveAndValidateUrl,
  type PinnedFetchResult,
  type ResolvedTarget,
} from "./ssrfGuard";

export type ScanProfile = "passive_only" | "passive_plus_ports";

export interface ScanExecutionResult {
  targetUrl: string;
  resolvedIp: string;
  scanProfile: ScanProfile;
  score: number;
  summaryCounts: Record<FindingSeverity, number>;
  observations: Record<string, unknown>;
  findings: NormalizedFinding[];
  scannedAt: string;
}

export interface ScannerDeps {
  resolveTarget: (
    rawUrl: string,
    options?: { allowedPorts?: ReadonlySet<number> }
  ) => Promise<ResolvedTarget>;
  fetchTarget: (
    rawUrl: string,
    opts?: { timeoutMs?: number; allowedPorts?: ReadonlySet<number> }
  ) => Promise<PinnedFetchResult>;
  probeTls: (target: ResolvedTarget, timeoutMs?: number) => Promise<TlsObservation>;
  probeHttpRedirect: (
    target: ResolvedTarget,
    timeoutMs?: number,
    allowedPorts?: ReadonlySet<number>
  ) => Promise<RedirectObservation>;
  probeDnsHygiene: (hostname: string, timeoutMs?: number) => Promise<DnsObservation>;
  probeExposedPorts: (pinnedIp: string, timeoutMs?: number) => Promise<number[]>;
}

const OVERALL_SCAN_TIMEOUT_MS = 15_000;
const HTTP_TIMEOUT_MS = 5_000;
const PROBE_TIMEOUT_MS = 4_000;
const PORT_TIMEOUT_MS = 2_000;

const defaultDeps: ScannerDeps = {
  resolveTarget: (rawUrl, options) => resolveAndValidateUrl(rawUrl, undefined, options),
  fetchTarget: (rawUrl, opts) => pinnedFetch(rawUrl, opts),
  probeTls,
  probeHttpRedirect,
  probeDnsHygiene,
  probeExposedPorts,
};

function withScanTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new AppError(504, "SCAN_TIMEOUT", "Passive scan exceeded overall timeout"));
    }, timeoutMs);

    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function buildSummaryCounts(
  findings: NormalizedFinding[]
): Record<FindingSeverity, number> {
  const counts: Record<FindingSeverity, number> = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
  };
  for (const finding of findings) {
    counts[finding.severity] += 1;
  }
  return counts;
}

function isIpLiteralHostname(hostname: string): boolean {
  const bareHost =
    hostname.startsWith("[") && hostname.endsWith("]")
      ? hostname.slice(1, -1)
      : hostname;
  return net.isIP(bareHost) !== 0;
}

export async function runPassiveScan(input: {
  targetUrl: string;
  profile: ScanProfile;
  allowedPorts?: ReadonlySet<number>;
  deps?: Partial<ScannerDeps>;
}): Promise<ScanExecutionResult> {
  const deps: ScannerDeps = { ...defaultDeps, ...input.deps };

  // Validate and pin target immediately; throws 400 SSRF_BLOCKED (or 403 PORT_REQUIRES_VERIFIED_DOMAIN).
  const target = input.allowedPorts
    ? await deps.resolveTarget(input.targetUrl, { allowedPorts: input.allowedPorts })
    : await deps.resolveTarget(input.targetUrl);
  const skipDns = isIpLiteralHostname(target.hostname);

  const probeWork = async () => {
    const httpPromise = deps
      .fetchTarget(
        target.url.href,
        input.allowedPorts
          ? { timeoutMs: HTTP_TIMEOUT_MS, allowedPorts: input.allowedPorts }
          : { timeoutMs: HTTP_TIMEOUT_MS }
      )
      .then((res) => ({ ok: true as const, res }))
      .catch((err: unknown) => {
        if (
          err instanceof AppError &&
          (err.code === "SSRF_BLOCKED" || err.code === "PORT_REQUIRES_VERIFIED_DOMAIN")
        ) {
          throw err;
        }
        return {
          ok: false as const,
          error: err instanceof Error ? err.message : "HTTP probe failed",
        };
      });

    const tlsPromise = deps.probeTls(target, PROBE_TIMEOUT_MS);
    const redirectPromise = deps.probeHttpRedirect(
      target,
      PROBE_TIMEOUT_MS,
      input.allowedPorts
    );
    const dnsPromise = skipDns
      ? Promise.resolve(null)
      : deps.probeDnsHygiene(target.hostname, PROBE_TIMEOUT_MS);
    const portsPromise =
      input.profile === "passive_plus_ports"
        ? deps.probeExposedPorts(target.pinnedIp, PORT_TIMEOUT_MS)
        : Promise.resolve(null);

    const [httpOutcome, tlsObs, redirectObs, dnsObs, openPorts] = await Promise.all([
      httpPromise,
      tlsPromise,
      redirectPromise,
      dnsPromise,
      portsPromise,
    ]);

    return { httpOutcome, tlsObs, redirectObs, dnsObs, openPorts };
  };

  const { httpOutcome, tlsObs, redirectObs, dnsObs, openPorts } =
    await withScanTimeout(probeWork(), OVERALL_SCAN_TIMEOUT_MS);

  const findings: NormalizedFinding[] = [
    ...evaluateTls(tlsObs),
    ...evaluateRedirect(redirectObs),
    ...(httpOutcome.ok
      ? evaluateHeaders(httpOutcome.res.headers, httpOutcome.res.finalUrl)
      : []),
    ...(dnsObs !== null ? evaluateDns(dnsObs) : []),
    ...(input.profile === "passive_plus_ports" && openPorts !== null
      ? evaluatePorts(openPorts)
      : []),
  ];

  const totalDeduction = findings.reduce(
    (sum, finding) => sum + SEVERITY_WEIGHTS[finding.severity],
    0
  );
  const score = Math.max(0, 100 - totalDeduction);

  const observations: Record<string, unknown> = {
    http: httpOutcome.ok
      ? {
          finalUrl: httpOutcome.res.finalUrl,
          statusCode: httpOutcome.res.statusCode,
          hops: httpOutcome.res.hops,
        }
      : { error: httpOutcome.error },
    tls: tlsObs,
    redirect: redirectObs,
    dns: dnsObs ?? { skipped: true, reason: "ip_literal" },
    ...(input.profile === "passive_plus_ports" ? { openPorts: openPorts ?? [] } : {}),
  };

  return {
    targetUrl: target.url.href,
    resolvedIp: target.pinnedIp,
    scanProfile: input.profile,
    score,
    summaryCounts: buildSummaryCounts(findings),
    observations,
    findings,
    scannedAt: new Date().toISOString(),
  };
}
