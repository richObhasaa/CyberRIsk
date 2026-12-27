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

export interface DnsResolverDeps {
  lookupFn?: (hostname: string) => Promise<Array<{ address: string; family: number }>>;
  resolveTxtFn?: (hostname: string) => Promise<string[][]>;
  resolveCaaFn?: (hostname: string) => Promise<unknown[]>;
}

const DEFINITIVE_DNS_ERRORS = new Set(["ENODATA", "ENOTFOUND"]);

const TWO_LEVEL_PUBLIC_SUFFIXES = new Set([
  "co.uk",
  "org.uk",
  "ac.uk",
  "gov.uk",
  "com.au",
  "net.au",
  "org.au",
  "co.nz",
  "co.jp",
  "ne.jp",
  "or.jp",
  "com.br",
  "com.sg",
  "co.id",
  "or.id",
  "ac.id",
  "go.id",
  "co.in",
  "co.kr",
  "com.cn",
  "com.tw",
  "com.hk",
  "co.za",
  "com.mx",
]);

export function parentDomainCandidates(hostname: string): string[] {
  const normalized = hostname.trim().toLowerCase().replace(/\.+$/, "");
  if (!normalized) {
    return [];
  }

  const labels = normalized.split(".").filter(Boolean);
  if (labels.length === 0) {
    return [];
  }

  const lastTwo = labels.length >= 2 ? labels.slice(-2).join(".") : "";
  const minLabels = TWO_LEVEL_PUBLIC_SUFFIXES.has(lastTwo) ? 3 : 2;

  if (labels.length < minLabels) {
    return [labels.join(".")];
  }

  const candidates: string[] = [];
  for (let i = 0; i <= labels.length - minLabels; i += 1) {
    candidates.push(labels.slice(i).join("."));
  }
  return candidates;
}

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

async function lookupSpf(
  candidates: string[],
  resolveTxtFn: (hostname: string) => Promise<string[][]>,
  deadline: number
): Promise<{ txtRecords: string[]; anyValue: boolean; answered: boolean }> {
  let exactTxtRecords: string[] | null = null;
  let anyValue = false;
  let allAnswered = true;

  for (let i = 0; i < candidates.length; i += 1) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      allAnswered = false;
      break;
    }
    const res = await attempt(resolveTxtFn(candidates[i]), remaining);
    if (!res.answered) {
      allAnswered = false;
    }
    if (res.value !== null) {
      anyValue = true;
      const flattened = flattenTxtRecords(res.value);
      if (i === 0) {
        exactTxtRecords = flattened;
      }
      if (flattened.some((r) => r.trim().toLowerCase().startsWith("v=spf1"))) {
        return { txtRecords: flattened, anyValue: true, answered: allAnswered };
      }
    }
  }

  return {
    txtRecords: exactTxtRecords ?? [],
    anyValue,
    answered: allAnswered,
  };
}

async function lookupDmarc(
  candidates: string[],
  resolveTxtFn: (hostname: string) => Promise<string[][]>,
  deadline: number
): Promise<{ dmarcRecords: string[]; anyValue: boolean; answered: boolean }> {
  let exactDmarcRecords: string[] | null = null;
  let anyValue = false;
  let allAnswered = true;

  for (let i = 0; i < candidates.length; i += 1) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      allAnswered = false;
      break;
    }
    const res = await attempt(resolveTxtFn(`_dmarc.${candidates[i]}`), remaining);
    if (!res.answered) {
      allAnswered = false;
    }
    if (res.value !== null) {
      anyValue = true;
      const flattened = flattenTxtRecords(res.value);
      if (i === 0) {
        exactDmarcRecords = flattened;
      }
      if (flattened.some((r) => r.trim().toLowerCase().startsWith("v=dmarc1"))) {
        return { dmarcRecords: flattened, anyValue: true, answered: allAnswered };
      }
    }
  }

  return {
    dmarcRecords: exactDmarcRecords ?? [],
    anyValue,
    answered: allAnswered,
  };
}

async function lookupCaa(
  candidates: string[],
  resolveCaaFn: (hostname: string) => Promise<unknown[]>,
  deadline: number
): Promise<{ caaRecords: unknown[]; anyValue: boolean; answered: boolean }> {
  let anyValue = false;
  let allAnswered = true;

  for (const candidate of candidates) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      allAnswered = false;
      break;
    }
    const res = await attempt(resolveCaaFn(candidate), remaining);
    if (!res.answered) {
      allAnswered = false;
    }
    if (res.value !== null) {
      anyValue = true;
      if (res.value.length > 0) {
        return { caaRecords: res.value, anyValue: true, answered: allAnswered };
      }
    }
  }

  return {
    caaRecords: [],
    anyValue,
    answered: allAnswered,
  };
}

export async function probeDnsHygiene(
  hostname: string,
  timeoutMs = 4000,
  deps?: DnsResolverDeps
): Promise<DnsObservation> {
  const lookupFn = deps?.lookupFn ?? ((h: string) => dnsLookup(h, { all: true }));
  const resolveTxtFn = deps?.resolveTxtFn ?? resolveTxt;
  const resolveCaaFn = deps?.resolveCaaFn ?? resolveCaa;

  const candidates = parentDomainCandidates(hostname);
  const deadline = Date.now() + timeoutMs;

  const [lookupRes, spfRes, dmarcRes, caaRes] = await Promise.all([
    withTimeout(lookupFn(hostname), timeoutMs).catch(() => null),
    lookupSpf(candidates, resolveTxtFn, deadline),
    lookupDmarc(candidates, resolveTxtFn, deadline),
    lookupCaa(candidates, resolveCaaFn, deadline),
  ]);

  const resolved =
    (Array.isArray(lookupRes) && lookupRes.length > 0) ||
    spfRes.anyValue ||
    dmarcRes.anyValue ||
    caaRes.anyValue;

  return {
    resolved,
    txtRecords: spfRes.txtRecords,
    dmarcRecords: dmarcRes.dmarcRecords,
    caaRecords: caaRes.caaRecords,
    answered: {
      txt: spfRes.answered,
      dmarc: dmarcRes.answered,
      caa: caaRes.answered,
    },
  };
}
