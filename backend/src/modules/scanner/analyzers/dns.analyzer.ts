import { lookup as dnsLookup, resolveCaa, resolveTxt } from "node:dns/promises";
import { createFinding, type NormalizedFinding } from "../controlMap";

export interface DnsObservation {
  resolved: boolean;
  txtRecords: string[];
  dmarcRecords: string[];
  caaRecords: unknown[];
  // Per record type: true when the resolver gave a real answer (records or NXDOMAIN/NODATA), not a timeout or SERVFAIL.
  answered?: { txt: boolean; dmarc: boolean; caa: boolean };
}

const DEFINITIVE_DNS_ERRORS = new Set(["ENODATA", "ENOTFOUND"]);

interface DnsAttempt<T> {
  value: T | null;
  answered: boolean;
}

function attempt<T>(promise: Promise<T>, timeoutMs: number): Promise<DnsAttempt<T>> {
  return withTimeout(promise, timeoutMs).then(
    (value) => ({ value, answered: true }),
    (err: unknown) => ({
      value: null,
      answered:
        typeof err === "object" &&
        err !== null &&
        "code" in err &&
        typeof err.code === "string" &&
        DEFINITIVE_DNS_ERRORS.has(err.code),
    })
  );
}

const DMARC_POLICY_NONE_RE = /(?:^|;)\s*p\s*=\s*none(?:\s*;|$)/i;

export function evaluateDns(obs: DnsObservation): NormalizedFinding[] {
  const findings: NormalizedFinding[] = [];

  if (!obs.resolved) {
    findings.push(
      createFinding(
        "DNS_RESOLUTION_FAILED",
        "high",
        "Hostname failed DNS resolution during hygiene inspection.",
        { resolved: false }
      )
    );
    return findings;
  }

  const hasSpf = obs.txtRecords.some((r) => r.trim().toLowerCase().startsWith("v=spf1"));
  if (!hasSpf) {
    findings.push(
      createFinding(
        "SPF_MISSING",
        "medium",
        "No SPF (v=spf1) TXT record was found for the domain.",
        { txtRecordCount: obs.txtRecords.length }
      )
    );
  }

  const dmarcRecord = obs.dmarcRecords.find((r) =>
    r.trim().toLowerCase().startsWith("v=dmarc1")
  );
  if (!dmarcRecord) {
    findings.push(
      createFinding(
        "DMARC_MISSING",
        "medium",
        "No DMARC (v=DMARC1) TXT record was found at _dmarc subdomain.",
        { dmarcRecordCount: obs.dmarcRecords.length }
      )
    );
  } else if (DMARC_POLICY_NONE_RE.test(dmarcRecord)) {
    findings.push(
      createFinding(
        "DMARC_POLICY_NONE",
        "low",
        "DMARC record is configured in monitoring mode (p=none) and does not enforce rejection or quarantine.",
        { dmarcRecord }
      )
    );
  }

  if (!Array.isArray(obs.caaRecords) || obs.caaRecords.length === 0) {
    findings.push(
      createFinding(
        "CAA_MISSING",
        "low",
        "No CAA DNS records were found to restrict certificate issuance.",
        { caaRecordCount: 0 }
      )
    );
  }

  return findings;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error("DNS lookup timed out"));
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

function flattenTxtRecords(records: string[][]): string[] {
  return records.map((chunks) => chunks.join(""));
}

export async function probeDnsHygiene(
  hostname: string,
  timeoutMs = 4000
): Promise<DnsObservation> {
  const [lookupRes, txtAttempt, dmarcAttempt, caaAttempt] = await Promise.all([
    withTimeout(dnsLookup(hostname, { all: true }), timeoutMs).catch(() => null),
    attempt(resolveTxt(hostname), timeoutMs),
    attempt(resolveTxt(`_dmarc.${hostname}`), timeoutMs),
    attempt(resolveCaa(hostname), timeoutMs),
  ]);
  const txtRes = txtAttempt.value;
  const dmarcRes = dmarcAttempt.value;
  const caaRes = caaAttempt.value;

  const resolved =
    (Array.isArray(lookupRes) && lookupRes.length > 0) ||
    txtRes !== null ||
    dmarcRes !== null ||
    caaRes !== null;

  return {
    resolved,
    txtRecords: txtRes ? flattenTxtRecords(txtRes) : [],
    dmarcRecords: dmarcRes ? flattenTxtRecords(dmarcRes) : [],
    caaRecords: caaRes ?? [],
    answered: {
      txt: txtAttempt.answered,
      dmarc: dmarcAttempt.answered,
      caa: caaAttempt.answered,
    },
  };
}
