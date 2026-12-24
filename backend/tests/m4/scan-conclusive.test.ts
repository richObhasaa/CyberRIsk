import crypto from "crypto";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ScannerDeps } from "../../src/modules/scanner/scanner.service";

type Row = Record<string, unknown>;

interface Filter {
  type: "eq" | "in" | "is" | "not_is" | "neq";
  col: string;
  val: unknown;
}

const store = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  usersByToken: new Map<string, { id: string; email: string }>(),
  scanDeps: {} as Partial<ScannerDeps>,
}));

function ensureTable(table: string): Row[] {
  if (!store.tables[table]) store.tables[table] = [];
  return store.tables[table];
}

function matchesFilters(row: Row, filters: Filter[]): boolean {
  return filters.every((f) => {
    if (f.type === "eq") return row[f.col] === f.val;
    if (f.type === "in") return Array.isArray(f.val) && f.val.includes(row[f.col]);
    if (f.type === "is") return row[f.col] === f.val;
    if (f.type === "neq") return row[f.col] !== f.val;
    return row[f.col] !== f.val;
  });
}

// Mimics PostgREST max-rows: a select without .range() silently returns at most this many rows.
const MAX_ROWS = 5;

function createQueryBuilder(table: string) {
  let operation: "select" | "insert" | "upsert" | "update" | "delete" = "select";
  let payload: Row | Row[] | null = null;
  let upsertConflictCols: string[] = [];
  let upsertIgnoreDuplicates = false;
  let orderBy: { col: string; ascending: boolean } | null = null;
  let limitCount: number | null = null;
  let rangeWindow: { from: number; to: number } | null = null;
  let cardinality: "many" | "single" | "maybeSingle" = "many";
  const filters: Filter[] = [];

  const one = (data: Row[]) =>
    cardinality === "single"
      ? data.length === 1
        ? { data: data[0], error: null }
        : { data: null, error: { message: "Expected single row" } }
      : cardinality === "maybeSingle"
        ? { data: data[0] ?? null, error: null }
        : { data, error: null };

  const execute = async () => {
    const rows = ensureTable(table);

    if (operation === "insert") {
      const items = Array.isArray(payload) ? payload : [payload!];
      const inserted = items.map((item) => {
        const row: Row = {
          id: item.id ?? crypto.randomUUID(),
          created_at: new Date().toISOString(),
          ...item,
        };
        rows.push(row);
        return row;
      });
      return one(inserted);
    }

    if (operation === "upsert") {
      const items = Array.isArray(payload) ? payload : [payload!];
      const saved: Row[] = [];
      for (const item of items) {
        const existing =
          upsertConflictCols.length > 0
            ? rows.find((r) => upsertConflictCols.every((col) => r[col] === item[col]))
            : undefined;
        if (existing) {
          if (!upsertIgnoreDuplicates) Object.assign(existing, item);
          saved.push(existing);
        } else {
          const row: Row = { id: item.id ?? crypto.randomUUID(), ...item };
          rows.push(row);
          saved.push(row);
        }
      }
      return one(saved);
    }

    if (operation === "update") {
      const matched = rows.filter((row) => matchesFilters(row, filters));
      for (const row of matched) Object.assign(row, payload);
      return one(matched);
    }

    if (operation === "delete") {
      const deleted = rows.filter((row) => matchesFilters(row, filters));
      store.tables[table] = rows.filter((row) => !matchesFilters(row, filters));
      return { data: deleted, error: null };
    }

    let result = rows.filter((row) => matchesFilters(row, filters));
    if (orderBy) {
      const { col, ascending } = orderBy;
      result = [...result].sort((a, b) => {
        const av = String(a[col] ?? "");
        const bv = String(b[col] ?? "");
        return ascending ? av.localeCompare(bv) : bv.localeCompare(av);
      });
    }
    if (rangeWindow) result = result.slice(rangeWindow.from, rangeWindow.to + 1);
    else result = result.slice(0, limitCount ?? MAX_ROWS);
    return one(result);
  };

  const builder: Record<string, unknown> = {
    select: () => builder,
    insert: (data: Row | Row[]) => {
      operation = "insert";
      payload = data;
      return builder;
    },
    upsert: (data: Row | Row[], opts?: { onConflict?: string; ignoreDuplicates?: boolean }) => {
      operation = "upsert";
      payload = data;
      upsertConflictCols = opts?.onConflict
        ? opts.onConflict.split(",").map((c) => c.trim())
        : [];
      upsertIgnoreDuplicates = opts?.ignoreDuplicates ?? false;
      return builder;
    },
    update: (data: Row) => {
      operation = "update";
      payload = data;
      return builder;
    },
    delete: () => {
      operation = "delete";
      return builder;
    },
    eq: (col: string, val: unknown) => {
      filters.push({ type: "eq", col, val });
      return builder;
    },
    in: (col: string, val: unknown[]) => {
      filters.push({ type: "in", col, val });
      return builder;
    },
    is: (col: string, val: unknown) => {
      filters.push({ type: "is", col, val });
      return builder;
    },
    neq: (col: string, val: unknown) => {
      filters.push({ type: "neq", col, val });
      return builder;
    },
    range: (from: number, to: number) => {
      rangeWindow = { from, to };
      return builder;
    },
    not: (col: string, operator: string, val: unknown) => {
      if (operator === "is") filters.push({ type: "not_is", col, val });
      return builder;
    },
    order: (col: string, opts?: { ascending?: boolean }) => {
      orderBy = { col, ascending: opts?.ascending ?? true };
      return builder;
    },
    limit: (count: number) => {
      limitCount = count;
      return builder;
    },
    single: () => {
      cardinality = "single";
      return execute();
    },
    maybeSingle: () => {
      cardinality = "maybeSingle";
      return execute();
    },
    then: (onFulfilled?: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) =>
      execute().then(onFulfilled, onRejected),
  };

  return builder;
}

const dnsMock = vi.hoisted(() => ({
  resolveTxt: vi.fn(),
  resolveCaa: vi.fn(),
  lookup: vi.fn(),
}));

vi.mock("node:dns/promises", () => dnsMock);

vi.mock("../../src/db/supabase", () => ({
  supabaseAdmin: {
    auth: {
      getUser: vi.fn(async (token: string) => {
        const user = store.usersByToken.get(token);
        if (!user) return { data: { user: null }, error: { message: "Invalid token" } };
        return { data: { user }, error: null };
      }),
    },
    from: vi.fn((table: string) => createQueryBuilder(table)),
    storage: { from: vi.fn(() => ({})) },
  },
  createSupabaseUserClient: vi.fn(),
}));

vi.mock("../../src/modules/scanner/scanner.service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/modules/scanner/scanner.service")>();
  return {
    ...actual,
    runPassiveScan: (input: Parameters<typeof actual.runPassiveScan>[0]) =>
      actual.runPassiveScan({ ...input, deps: store.scanDeps }),
  };
});

import { createApp } from "../../src/index";
import { probeDnsHygiene } from "../../src/modules/scanner/analyzers/dns.analyzer";
import { FINDING_CONTROL_MAP } from "../../src/modules/scanner/controlMap";
import { checkedControlCodes, isScanConclusiveForFinding } from "../../src/modules/scanner/conclusive";
import type { ResolvedTarget } from "../../src/modules/scanner/ssrfGuard";

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const LEAD_ID = "22222222-2222-4222-8222-222222222222";
const AUDITOR_ID = "44444444-4444-4444-8444-444444444444";
const FRAMEWORK_ID = "aaaa0000-0000-4000-8000-000000000001";
const DOMAIN_PR_ID = "bbbb0000-0000-4000-8000-000000000002";
const REQ_1_ID = "cccc0000-0000-4000-8000-000000000001";
const CTRL_1_ID = "dddd0000-0000-4000-8000-000000000001";
const ASSET_1_ID = "eeee0000-0000-4000-8000-000000000001";

const HOST_URL = "https://portal.acme.test/";

const CLEAN_HEADERS: Record<string, string> = {
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "Content-Security-Policy": "default-src 'self'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "geolocation=()",
};

const ALL_ANSWERED = { txt: true, dmarc: true, caa: true };

const HEALTHY_OBSERVATIONS: Record<string, unknown> = {
  http: { finalUrl: HOST_URL, statusCode: 200, hops: [HOST_URL] },
  tls: { available: true, protocol: "TLSv1.3", authorized: true, daysRemaining: 120 },
  redirect: {
    httpProbedUrl: "http://portal.acme.test/",
    finalUrl: HOST_URL,
    hops: ["http://portal.acme.test/", HOST_URL],
    statusCode: 200,
  },
  dns: {
    resolved: true,
    txtRecords: [],
    dmarcRecords: [],
    caaRecords: [],
    answered: ALL_ANSWERED,
  },
  openPorts: [],
};

const OUTAGE_OBSERVATIONS: Record<string, unknown> = {
  http: { error: "connect ECONNREFUSED" },
  tls: { available: false, error: "connect ECONNREFUSED" },
  redirect: {
    httpProbedUrl: "http://portal.acme.test/",
    finalUrl: null,
    hops: [],
    error: "connect ECONNREFUSED",
  },
  dns: {
    resolved: false,
    txtRecords: [],
    dmarcRecords: [],
    caaRecords: [],
    answered: { txt: false, dmarc: false, caa: false },
  },
  openPorts: [],
};

const PORT_TYPES = new Set([
  "EXPOSED_DB_PORT",
  "EXPOSED_TELNET",
  "EXPOSED_RDP",
  "EXPOSED_FTP",
  "EXPOSED_SSH",
]);

describe("isScanConclusiveForFinding", () => {
  const types = Object.keys(FINDING_CONTROL_MAP);

  it.each(types)("%s is conclusive on a healthy scan and inconclusive during an outage", (type) => {
    expect(isScanConclusiveForFinding(type, HEALTHY_OBSERVATIONS, "passive_plus_ports")).toBe(true);
    expect(isScanConclusiveForFinding(type, OUTAGE_OBSERVATIONS, "passive_plus_ports")).toBe(false);
    expect(isScanConclusiveForFinding(type, OUTAGE_OBSERVATIONS, "passive_only")).toBe(false);
    expect(isScanConclusiveForFinding(type, {}, "passive_plus_ports")).toBe(false);
  });

  it.each(types)("%s respects the scan profile", (type) => {
    expect(isScanConclusiveForFinding(type, HEALTHY_OBSERVATIONS, "passive_only")).toBe(
      !PORT_TYPES.has(type)
    );
  });

  it("treats unknown finding types as inconclusive", () => {
    expect(isScanConclusiveForFinding("NOT_A_FINDING", HEALTHY_OBSERVATIONS, "passive_plus_ports")).toBe(
      false
    );
  });

  it("does not trust a 5xx response for header and cookie findings", () => {
    const obs = { ...HEALTHY_OBSERVATIONS, http: { finalUrl: HOST_URL, statusCode: 503, hops: [] } };
    expect(isScanConclusiveForFinding("CSP_MISSING", obs, "passive_only")).toBe(false);
    expect(isScanConclusiveForFinding("SERVER_BANNER_LEAK", obs, "passive_only")).toBe(false);
    expect(isScanConclusiveForFinding("TLS_EXPIRED", obs, "passive_only")).toBe(true);
  });

  it.each([403, 408, 429])("does not trust a %i block page for header and cookie findings", (statusCode) => {
    const obs = { ...HEALTHY_OBSERVATIONS, http: { finalUrl: HOST_URL, statusCode, hops: [] } };
    expect(isScanConclusiveForFinding("COOKIE_MISSING_SECURE", obs, "passive_only")).toBe(false);
    expect(isScanConclusiveForFinding("CORS_WILDCARD_CREDENTIALS", obs, "passive_only")).toBe(false);
    expect(checkedControlCodes(obs, "passive_only")).not.toContain("CTRL-WEB-HARDENING");
  });

  it.each([401, 404])("still trusts a %i answer, many API roots reply that way", (statusCode) => {
    const obs = { ...HEALTHY_OBSERVATIONS, http: { finalUrl: HOST_URL, statusCode, hops: [] } };
    expect(isScanConclusiveForFinding("CSP_MISSING", obs, "passive_only")).toBe(true);
  });

  it("does not clear HSTS or Secure-cookie findings when the final URL was not HTTPS", () => {
    const obs = {
      ...HEALTHY_OBSERVATIONS,
      http: { finalUrl: "http://portal.acme.test/", statusCode: 200, hops: [] },
    };
    expect(isScanConclusiveForFinding("HSTS_MISSING", obs, "passive_only")).toBe(false);
    expect(isScanConclusiveForFinding("HSTS_WEAK", obs, "passive_only")).toBe(false);
    expect(isScanConclusiveForFinding("COOKIE_MISSING_SECURE", obs, "passive_only")).toBe(false);
    expect(isScanConclusiveForFinding("CSP_MISSING", obs, "passive_only")).toBe(true);
  });

  it("requires each DNS record lookup to have really answered", () => {
    const dns = (answered: Record<string, boolean>) => ({
      ...HEALTHY_OBSERVATIONS,
      dns: { resolved: true, txtRecords: [], dmarcRecords: [], caaRecords: [], answered },
    });
    const timedOutTxt = dns({ txt: false, dmarc: true, caa: true });
    expect(isScanConclusiveForFinding("SPF_MISSING", timedOutTxt, "passive_only")).toBe(false);
    expect(isScanConclusiveForFinding("DMARC_MISSING", timedOutTxt, "passive_only")).toBe(true);
    expect(isScanConclusiveForFinding("CAA_MISSING", timedOutTxt, "passive_only")).toBe(true);
    const noDmarcAnswer = dns({ txt: true, dmarc: false, caa: true });
    expect(isScanConclusiveForFinding("DMARC_POLICY_NONE", noDmarcAnswer, "passive_only")).toBe(false);
    expect(
      isScanConclusiveForFinding(
        "SPF_MISSING",
        { ...HEALTHY_OBSERVATIONS, dns: { skipped: true, reason: "ip_literal" } },
        "passive_only"
      )
    ).toBe(false);
  });

  it("needs a reachable host for port findings", () => {
    const hostDown = { ...OUTAGE_OBSERVATIONS, openPorts: [] };
    expect(isScanConclusiveForFinding("EXPOSED_DB_PORT", hostDown, "passive_plus_ports")).toBe(false);
    const httpOnly = { ...hostDown, http: HEALTHY_OBSERVATIONS.http };
    expect(isScanConclusiveForFinding("EXPOSED_DB_PORT", httpOnly, "passive_plus_ports")).toBe(true);
  });
});

describe("probeDnsHygiene answered flags", () => {
  const dnsError = (code: string) => Object.assign(new Error(code), { code });

  it("counts NODATA/NXDOMAIN as answers but not timeouts or SERVFAIL", async () => {
    dnsMock.lookup.mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
    dnsMock.resolveTxt.mockImplementation(async (name: string) => {
      if (name.startsWith("_dmarc.")) throw dnsError("ENOTFOUND");
      throw dnsError("ESERVFAIL");
    });
    dnsMock.resolveCaa.mockRejectedValue(dnsError("ENODATA"));

    const obs = await probeDnsHygiene("portal.acme.test", 500);
    expect(obs.resolved).toBe(true);
    expect(obs.answered).toEqual({ txt: false, dmarc: true, caa: true });
  });

  it("marks lookups that never return as unanswered", async () => {
    dnsMock.lookup.mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
    dnsMock.resolveTxt.mockReturnValue(new Promise(() => {}));
    dnsMock.resolveCaa.mockResolvedValue([{ issue: "letsencrypt.org" }]);

    const obs = await probeDnsHygiene("portal.acme.test", 50);
    expect(obs.answered).toEqual({ txt: false, dmarc: false, caa: true });
  });
});

describe("checkedControlCodes", () => {
  const nothing = {
    ...OUTAGE_OBSERVATIONS,
  };

  it("lists every scanner control for a healthy full scan", () => {
    expect(checkedControlCodes(HEALTHY_OBSERVATIONS, "passive_plus_ports").sort()).toEqual([
      "CTRL-DOMAIN-DNS",
      "CTRL-ENC-TRANSIT",
      "CTRL-NET-EXPOSURE",
      "CTRL-WEB-HARDENING",
    ]);
  });

  it("lists nothing for an outage", () => {
    expect(checkedControlCodes(nothing, "passive_plus_ports")).toEqual([]);
    expect(checkedControlCodes({}, "passive_only")).toEqual([]);
  });

  it("does not claim a port check for a passive_only scan", () => {
    expect(checkedControlCodes(HEALTHY_OBSERVATIONS, "passive_only")).not.toContain(
      "CTRL-NET-EXPOSURE"
    );
  });

  it("still passes CTRL-ENC-TRANSIT when only port 80 is closed", () => {
    const obs = { ...HEALTHY_OBSERVATIONS, redirect: OUTAGE_OBSERVATIONS.redirect };
    expect(checkedControlCodes(obs, "passive_only")).toContain("CTRL-ENC-TRANSIT");
  });

  it("requires all three DNS lookups to have answered", () => {
    const dns = { ...(HEALTHY_OBSERVATIONS.dns as object), answered: { txt: true, dmarc: false, caa: true } };
    expect(checkedControlCodes({ ...HEALTHY_OBSERVATIONS, dns }, "passive_only")).not.toContain(
      "CTRL-DOMAIN-DNS"
    );
    const legacyDns = { resolved: true, txtRecords: [], dmarcRecords: [], caaRecords: [] };
    expect(
      checkedControlCodes({ ...HEALTHY_OBSERVATIONS, dns: legacyDns }, "passive_only")
    ).not.toContain("CTRL-DOMAIN-DNS");
  });

  it("treats a 5xx response as not checking web hardening", () => {
    const http = { finalUrl: HOST_URL, statusCode: 502, hops: [] };
    expect(checkedControlCodes({ ...HEALTHY_OBSERVATIONS, http }, "passive_only")).not.toContain(
      "CTRL-WEB-HARDENING"
    );
  });
});

function makeTarget(): ResolvedTarget {
  const url = new URL(HOST_URL);
  return { url, hostname: url.hostname, pinnedIp: "93.184.216.34", family: 4 };
}

type SiteState = "exposed" | "outage" | "healthy";

function setSite(state: SiteState): void {
  store.scanDeps = {
    resolveTarget: async () => makeTarget(),
    fetchTarget:
      state === "outage"
        ? async () => {
            throw new Error("connect ECONNREFUSED");
          }
        : async () => ({
            finalUrl: HOST_URL,
            statusCode: 200,
            headers: CLEAN_HEADERS,
            hops: [HOST_URL],
            pinnedIp: "93.184.216.34",
          }),
    probeTls: async () =>
      state === "outage"
        ? { available: false, error: "connect ECONNREFUSED" }
        : {
            available: true,
            protocol: "TLSv1.3",
            authorized: true,
            daysRemaining: state === "exposed" ? -3 : 120,
          },
    probeHttpRedirect: async () =>
      state === "outage"
        ? { httpProbedUrl: "http://portal.acme.test/", finalUrl: null, hops: [], error: "refused" }
        : {
            httpProbedUrl: "http://portal.acme.test/",
            finalUrl: HOST_URL,
            hops: ["http://portal.acme.test/", HOST_URL],
            statusCode: 200,
          },
    probeDnsHygiene: async () => ({
      resolved: true,
      txtRecords: ["v=spf1 -all"],
      dmarcRecords: ["v=DMARC1; p=reject"],
      caaRecords: [{ issue: "letsencrypt.org" }],
      answered: ALL_ANSWERED,
    }),
    probeExposedPorts: async () => (state === "exposed" ? [5432] : []),
  };
}

function seedBase(ctrlCode: string) {
  store.usersByToken.set("lead-tok", { id: LEAD_ID, email: "lead@assetra.io" });
  store.usersByToken.set("auditor-tok", { id: AUDITOR_ID, email: "auditor@assetra.io" });
  ensureTable("organizations").push({ id: ORG_ID, name: "Acme Corp", slug: "acme-corp" });
  ensureTable("organization_members").push(
    { organization_id: ORG_ID, user_id: LEAD_ID, role: "security_lead", audience_tag: null },
    { organization_id: ORG_ID, user_id: AUDITOR_ID, role: "auditor", audience_tag: null }
  );
  ensureTable("organization_domains").push({
    id: crypto.randomUUID(),
    organization_id: ORG_ID,
    domain: "acme.test",
    verification_token: "assetra-verify=x",
    verified_at: new Date().toISOString(),
    verified_by: LEAD_ID,
  });
  ensureTable("organization_assets").push({
    id: ASSET_1_ID,
    organization_id: ORG_ID,
    name: "Customer Portal",
    asset_type: "web_app",
    url: HOST_URL,
    hostname: "portal.acme.test",
    owner: "Platform",
    location: "us-east-1",
    environment: "prod",
    confidentiality: "high",
    integrity: "high",
    availability: "high",
    cia_impact_score: 5.0,
    status: "active",
  });
  ensureTable("frameworks").push({
    id: FRAMEWORK_ID,
    code: "nist_csf_2",
    name: "NIST CSF 2.0",
    version: "2.0",
    is_active: true,
  });
  ensureTable("framework_domains").push({
    id: DOMAIN_PR_ID,
    framework_id: FRAMEWORK_ID,
    code: "PR",
    name: "Protect",
    sort_order: 1,
  });
  ensureTable("framework_requirements").push({
    id: REQ_1_ID,
    domain_id: DOMAIN_PR_ID,
    code: "PR.DS-01",
    title: "Data protection",
    description: "Protect data",
  });
  seedControl(ctrlCode);
}

function seedControl(ctrlCode: string) {
  ensureTable("controls").push({
    id: CTRL_1_ID,
    code: ctrlCode,
    title: "Network exposure",
    plain_question: "Are ports closed?",
    audience_tag: "technical",
    applicable_asset_types: ["web_app"],
    scoping_tags: ["has_public_web"],
    rubric_json: { "1": "None", "5": "Optimized" },
    weight: 2.0,
    default_target_maturity: 3.0,
  });
  ensureTable("control_framework_mappings").push({
    control_id: CTRL_1_ID,
    requirement_id: REQ_1_ID,
  });
}

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

describe("scanAsset only resolves findings a scan could conclusively clear", () => {
  const app = createApp();

  beforeEach(() => {
    for (const key of Object.keys(store.tables)) delete store.tables[key];
    store.usersByToken.clear();
    seedBase("CTRL-NET-EXPOSURE");
  });

  const scanRoute = `/api/v1/orgs/${ORG_ID}/assets/${ASSET_1_ID}/scan`;

  async function scan(site: SiteState) {
    setSite(site);
    const res = await request(app).post(scanRoute).set(auth("lead-tok"));
    expect(res.status).toBe(201);
    return res;
  }

  const statusOf = (type: string) =>
    ensureTable("asset_scan_findings")
      .filter((f) => f.finding_type === type)
      .map((f) => f.status);

  const types = (list: Array<{ findingType: string }>) => list.map((f) => f.findingType);

  it("keeps TLS_EXPIRED and EXPOSED_DB_PORT open when a re-scan hits an outage", async () => {
    const first = await scan("exposed");
    expect(types(first.body.diff.newFindings).sort()).toEqual(["EXPOSED_DB_PORT", "TLS_EXPIRED"]);

    const outage = await scan("outage");
    expect(types(outage.body.findings.map((f: { finding_type: string }) => ({ findingType: f.finding_type })))).toContain(
      "TLS_UNAVAILABLE"
    );
    expect(statusOf("TLS_EXPIRED")).toEqual(["open"]);
    expect(statusOf("EXPOSED_DB_PORT")).toEqual(["open"]);
    expect(types(outage.body.diff.resolvedFindings)).not.toContain("TLS_EXPIRED");
    expect(types(outage.body.diff.resolvedFindings)).not.toContain("EXPOSED_DB_PORT");

    const stored = ensureTable("asset_scans").find((s) => s.id === outage.body.scan.id);
    expect(types((stored?.diff_json as { resolvedFindings: Array<{ findingType: string }> }).resolvedFindings)).not.toContain(
      "TLS_EXPIRED"
    );
  });

  it("resolves them when a healthy re-scan shows they are gone", async () => {
    await scan("exposed");
    const healthy = await scan("healthy");
    expect(statusOf("TLS_EXPIRED")).toEqual(["resolved"]);
    expect(statusOf("EXPOSED_DB_PORT")).toEqual(["resolved"]);
    expect(types(healthy.body.diff.resolvedFindings).sort()).toEqual(["EXPOSED_DB_PORT", "TLS_EXPIRED"]);
  });

  it("clears them after an outage once a later healthy scan arrives", async () => {
    await scan("exposed");
    await scan("outage");
    await scan("healthy");
    expect(statusOf("TLS_EXPIRED")).toEqual(["resolved"]);
    expect(statusOf("EXPOSED_DB_PORT")).toEqual(["resolved"]);
    expect(statusOf("TLS_UNAVAILABLE")).toEqual(["resolved"]);
  });

  async function createAssessment() {
    const created = await request(app)
      .post(`/api/v1/orgs/${ORG_ID}/assessments`)
      .set(auth("lead-tok"))
      .send({
        title: "Q1 2026 NIST CSF 2.0",
        framework_code: "nist_csf_2",
        period_start: "2026-01-01",
        period_end: "2026-03-31",
        target_maturity_default: 3.0,
      });
    expect(created.status).toBe(201);
    const id = created.body.assessment.id as string;
    return { id, path: `/api/v1/orgs/${ORG_ID}/assessments/${id}` };
  }

  it("keeps an EVIDENCE_CONFLICT alive across an outage re-scan and resubmit", async () => {
    await scan("exposed");

    const created = await request(app)
      .post(`/api/v1/orgs/${ORG_ID}/assessments`)
      .set(auth("lead-tok"))
      .send({
        title: "Q1 2026 NIST CSF 2.0",
        framework_code: "nist_csf_2",
        period_start: "2026-01-01",
        period_end: "2026-03-31",
        target_maturity_default: 3.0,
      });
    expect(created.status).toBe(201);
    const assessmentId = created.body.assessment.id as string;
    const base = `/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}`;

    await request(app)
      .put(`${base}/controls/${CTRL_1_ID}`)
      .set(auth("lead-tok"))
      .send({ claimed_maturity: 4 });
    expect((await request(app).post(`${base}/submit`).set(auth("lead-tok"))).status).toBe(200);

    const flagsOf = () =>
      ensureTable("control_assessments").find(
        (r) => r.assessment_id === assessmentId && r.control_id === CTRL_1_ID
      )?.flags_json;
    expect(flagsOf()).toContain("EVIDENCE_CONFLICT");

    const review = await request(app)
      .post(`${base}/review`)
      .set(auth("auditor-tok"))
      .send({
        request_revision: true,
        control_reviews: [
          {
            control_id: CTRL_1_ID,
            auditor_review_status: "revision_required",
            auditor_comment: "Re-scan and confirm.",
          },
        ],
      });
    expect(review.status).toBe(200);

    const outage = await scan("outage");
    expect((await request(app).post(`${base}/submit`).set(auth("lead-tok"))).status).toBe(200);

    const snapshot = ensureTable("assessment_asset_snapshots").find(
      (s) => s.assessment_id === assessmentId
    );
    expect(snapshot?.latest_scan_id).toBe(outage.body.scan.id);
    expect(flagsOf()).toContain("EVIDENCE_CONFLICT");
  });

  it("does not let an outage scan count as a passing scan for an unproven control", async () => {
    store.tables.controls = [];
    store.tables.control_framework_mappings = [];
    seedControl("CTRL-WEB-HARDENING");
    await scan("healthy");

    const base = await createAssessment();
    const flagsOf = () =>
      ensureTable("control_assessments").find(
        (r) => r.assessment_id === base.id && r.control_id === CTRL_1_ID
      )?.flags_json;

    await request(app)
      .put(`${base.path}/controls/${CTRL_1_ID}`)
      .set(auth("lead-tok"))
      .send({ claimed_maturity: 3 });
    expect(flagsOf()).not.toContain("UNVERIFIED_CLAIM");

    await scan("outage");
    expect((await request(app).post(`${base.path}/submit`).set(auth("lead-tok"))).status).toBe(200);
    expect(flagsOf()).toContain("UNVERIFIED_CLAIM");
  });

  it("still raises EVIDENCE_CONFLICT when the critical finding lies beyond the first page of rows", async () => {
    const scanId = crypto.randomUUID();
    ensureTable("asset_scans").push({
      id: scanId,
      organization_id: ORG_ID,
      asset_id: ASSET_1_ID,
      scan_profile: "passive_plus_ports",
      target_url: HOST_URL,
      score: 50,
      summary_counts_json: {},
      observations_json: HEALTHY_OBSERVATIONS,
      triggered_by: LEAD_ID,
      scanned_at: new Date().toISOString(),
    });
    const finding = (id: string, type: string, control: string, severity: string) => ({
      id,
      scan_id: scanId,
      organization_id: ORG_ID,
      asset_id: ASSET_1_ID,
      control_code: control,
      finding_type: type,
      severity,
      title: type,
      description: type,
      remediation_hint: "fix",
      evidence_detail_json: {},
      status: "open",
    });
    for (let i = 0; i < 8; i++) {
      ensureTable("asset_scan_findings").push(
        finding(`0000000${i}-0000-4000-8000-000000000000`, "XCTO_MISSING", "CTRL-WEB-HARDENING", "low")
      );
    }
    ensureTable("asset_scan_findings").push(
      finding("ffffffff-0000-4000-8000-000000000000", "EXPOSED_DB_PORT", "CTRL-NET-EXPOSURE", "critical")
    );

    const base = await createAssessment();
    await request(app)
      .put(`${base.path}/controls/${CTRL_1_ID}`)
      .set(auth("lead-tok"))
      .send({ claimed_maturity: 4 });
    expect((await request(app).post(`${base.path}/submit`).set(auth("lead-tok"))).status).toBe(200);
    const flags = ensureTable("control_assessments").find(
      (r) => r.assessment_id === base.id && r.control_id === CTRL_1_ID
    )?.flags_json;
    expect(flags).toContain("EVIDENCE_CONFLICT");
  });

  it("resolves every old duplicate on a clean re-scan, past the first page of rows", async () => {
    const scanId = crypto.randomUUID();
    ensureTable("asset_scans").push({
      id: scanId,
      organization_id: ORG_ID,
      asset_id: ASSET_1_ID,
      scan_profile: "passive_plus_ports",
      target_url: HOST_URL,
      scanned_at: "2026-01-01T00:00:00.000Z",
    });
    for (let i = 0; i < 12; i++) {
      ensureTable("asset_scan_findings").push({
        id: crypto.randomUUID(),
        scan_id: scanId,
        organization_id: ORG_ID,
        asset_id: ASSET_1_ID,
        control_code: "CTRL-NET-EXPOSURE",
        finding_type: "EXPOSED_DB_PORT",
        severity: "critical",
        title: "db",
        description: "db",
        remediation_hint: "fix",
        evidence_detail_json: {},
        status: "open",
      });
    }
    await scan("healthy");
    const statuses = ensureTable("asset_scan_findings")
      .filter((f) => f.finding_type === "EXPOSED_DB_PORT")
      .map((f) => f.status);
    expect(statuses).toHaveLength(12);
    expect(statuses.every((st) => st === "resolved")).toBe(true);
  });
});
