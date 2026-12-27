import crypto from "crypto";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ScanExecutionResult } from "../../src/modules/scanner/scanner.service";

type Row = Record<string, unknown>;

interface Filter {
  type: "eq" | "in" | "is" | "not_is" | "gt" | "neq";
  col: string;
  val: unknown;
}

const store = vi.hoisted(() => ({
  tables: {
    organizations: [] as Row[],
    organization_members: [] as Row[],
    organization_domains: [] as Row[],
    organization_assets: [] as Row[],
    asset_scans: [] as Row[],
    asset_scan_findings: [] as Row[],
    audit_logs: [] as Row[],
  } as Record<string, Row[]>,
  usersByToken: new Map<string, { id: string; email: string }>(),
  dnsTxtRecords: new Map<string, string[][]>(),
  scanQueue: [] as ScanExecutionResult[],
}));

const resolveTxtMock = vi.hoisted(() =>
  vi.fn(async (domain: string): Promise<string[][]> => {
    const records = store.dnsTxtRecords.get(domain);
    if (!records) {
      const err = new Error(`queryTxt ENOTFOUND ${domain}`) as NodeJS.ErrnoException;
      err.code = "ENOTFOUND";
      throw err;
    }
    return records;
  })
);

const runPassiveScanMock = vi.hoisted(() =>
  vi.fn(async (input: { targetUrl: string; profile: string }): Promise<ScanExecutionResult> => {
    const queued = store.scanQueue.shift();
    if (queued) {
      return {
        ...queued,
        targetUrl: input.targetUrl,
        scanProfile: input.profile as ScanExecutionResult["scanProfile"],
      };
    }
    return {
      targetUrl: input.targetUrl,
      resolvedIp: "93.184.216.34",
      scanProfile: input.profile as ScanExecutionResult["scanProfile"],
      score: 80,
      summaryCounts: { critical: 0, high: 1, medium: 0, low: 0 },
      observations: {
        tls: { available: true },
        http: { finalUrl: "https://example.com/", statusCode: 200, hops: [] },
      },
      findings: [
        {
          findingType: "HSTS_MISSING",
          controlCode: "CTRL-ENC-TRANSIT",
          severity: "high",
          title: "Missing Strict-Transport-Security Header",
          description: "Strict-Transport-Security header was not present.",
          remediationHint: "Add Strict-Transport-Security header.",
          evidenceDetail: {},
        },
      ],
      scannedAt: new Date().toISOString(),
    };
  })
);

function resetStore() {
  store.tables.organizations = [];
  store.tables.organization_members = [];
  store.tables.organization_domains = [];
  store.tables.organization_assets = [];
  store.tables.asset_scans = [];
  store.tables.asset_scan_findings = [];
  store.tables.audit_logs = [];
  store.usersByToken.clear();
  store.dnsTxtRecords.clear();
  store.scanQueue = [];
  resolveTxtMock.mockClear();
  runPassiveScanMock.mockClear();
}

function matchesFilters(row: Row, filters: Filter[]): boolean {
  return filters.every((f) => {
    const value = row[f.col];
    if (f.type === "eq") return value === f.val;
    if (f.type === "neq") return value !== f.val;
    if (f.type === "in") return Array.isArray(f.val) && f.val.includes(value);
    if (f.type === "is") return value === f.val;
    if (f.type === "not_is") return value !== f.val;
    if (f.type === "gt") {
      if (value == null || f.val == null) return false;
      return String(value) > String(f.val);
    }
    return false;
  });
}

function createQueryBuilder(table: string) {
  let operation: "select" | "insert" | "update" | "delete" = "select";
  let payload: Row | Row[] | null = null;
  let headOnly = false;
  let wantsCount = false;
  let orderBy: { col: string; ascending: boolean } | null = null;
  let limitCount: number | null = null;
  let rangeWindow: { from: number; to: number } | null = null;
  let cardinality: "many" | "single" | "maybeSingle" = "many";
  const filters: Filter[] = [];

  const getRows = () => {
    if (!store.tables[table]) store.tables[table] = [];
    return store.tables[table];
  };

  const execute = async () => {
    const rows = getRows();

    if (operation === "insert" && payload) {
      const items = Array.isArray(payload) ? payload : [payload];
      const insertedRows: Row[] = [];

      for (const item of items) {
        if (table === "organization_domains") {
          const duplicate = rows.some(
            (r) =>
              r.organization_id === item.organization_id && r.domain === item.domain
          );
          if (duplicate) {
            return {
              data: null,
              error: { code: "23505", message: "duplicate key value" },
              count: null,
            };
          }
        }
        const inserted: Row = {
          id: crypto.randomUUID(),
          created_at: new Date().toISOString(),
          ...item,
        };
        if (table === "organization_domains" && inserted.verified_at === undefined) {
          inserted.verified_at = null;
        }
        rows.push(inserted);
        insertedRows.push({ ...inserted });
      }

      if (cardinality === "single" || cardinality === "maybeSingle") {
        return { data: insertedRows[0] ?? null, error: null, count: null };
      }
      return { data: insertedRows, error: null, count: insertedRows.length };
    }

    const matched = rows.filter((r) => matchesFilters(r, filters));

    if (operation === "update" && payload && !Array.isArray(payload)) {
      const updated = matched.map((row) => {
        Object.assign(row, payload);
        return { ...row };
      });
      if (cardinality === "single") {
        if (updated.length !== 1) {
          return {
            data: null,
            error: { message: `Expected 1 row, got ${updated.length}` },
            count: null,
          };
        }
        return { data: updated[0], error: null, count: null };
      }
      if (cardinality === "maybeSingle") {
        return { data: updated[0] ?? null, error: null, count: null };
      }
      return { data: updated, error: null, count: updated.length };
    }

    if (operation === "delete") {
      store.tables[table] = rows.filter((r) => !matchesFilters(r, filters));
      return { data: matched.map((r) => ({ ...r })), error: null, count: matched.length };
    }

    let result = matched.map((r) => ({ ...r }));
    if (orderBy) {
      const { col, ascending } = orderBy;
      result.sort((a, b) => {
        const av = String(a[col] ?? "");
        const bv = String(b[col] ?? "");
        return ascending ? av.localeCompare(bv) : bv.localeCompare(av);
      });
    }
    if (rangeWindow) {
      result = result.slice(rangeWindow.from, rangeWindow.to + 1);
    }
    if (limitCount !== null) {
      result = result.slice(0, limitCount);
    }

    if (headOnly) {
      return { data: null, error: null, count: wantsCount ? result.length : null };
    }
    if (cardinality === "single") {
      if (result.length !== 1) {
        return {
          data: null,
          error: { message: `Expected 1 row, got ${result.length}` },
          count: null,
        };
      }
      return { data: result[0], error: null, count: wantsCount ? 1 : null };
    }
    if (cardinality === "maybeSingle") {
      return {
        data: result[0] ?? null,
        error: null,
        count: wantsCount ? result.length : null,
      };
    }

    return { data: result, error: null, count: wantsCount ? result.length : null };
  };

  const builder = {
    select(_cols?: string, opts?: { count?: string; head?: boolean }) {
      if (opts?.count === "exact") wantsCount = true;
      if (opts?.head) headOnly = true;
      return builder;
    },
    insert(row: Row | Row[]) {
      operation = "insert";
      payload = Array.isArray(row) ? row.map((r) => ({ ...r })) : { ...row };
      return builder;
    },
    update(patch: Row) {
      operation = "update";
      payload = { ...patch };
      return builder;
    },
    delete() {
      operation = "delete";
      return builder;
    },
    eq(col: string, val: unknown) {
      filters.push({ type: "eq", col, val });
      return builder;
    },
    neq(col: string, val: unknown) {
      filters.push({ type: "neq", col, val });
      return builder;
    },
    in(col: string, val: unknown[]) {
      filters.push({ type: "in", col, val });
      return builder;
    },
    is(col: string, val: unknown) {
      filters.push({ type: "is", col, val });
      return builder;
    },
    not(col: string, operator: string, val: unknown) {
      if (operator === "is") {
        filters.push({ type: "not_is", col, val });
      }
      return builder;
    },
    gt(col: string, val: unknown) {
      filters.push({ type: "gt", col, val });
      return builder;
    },
    order(col: string, opts?: { ascending?: boolean }) {
      orderBy = { col, ascending: opts?.ascending ?? true };
      return builder;
    },
    limit(count: number) {
      limitCount = count;
      return builder;
    },
    range(from: number, to: number) {
      rangeWindow = { from, to };
      return builder;
    },
    single() {
      cardinality = "single";
      return execute();
    },
    maybeSingle() {
      cardinality = "maybeSingle";
      return execute();
    },
    then<TResult1 = Awaited<ReturnType<typeof execute>>, TResult2 = never>(
      onfulfilled?:
        | ((value: Awaited<ReturnType<typeof execute>>) => TResult1 | PromiseLike<TResult1>)
        | null,
      onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
    ) {
      return execute().then(onfulfilled, onrejected);
    },
  };

  return builder;
}

vi.mock("node:dns/promises", () => ({
  resolveTxt: resolveTxtMock,
  lookup: vi.fn(async () => [{ address: "93.184.216.34", family: 4 }]),
}));

vi.mock("../../src/modules/scanner/scanner.service", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../src/modules/scanner/scanner.service")>();
  return {
    ...actual,
    runPassiveScan: runPassiveScanMock,
  };
});

vi.mock("../../src/db/supabase", () => ({
  supabaseAdmin: {
    auth: {
      getUser: vi.fn(async (token: string) => {
        const user = store.usersByToken.get(token);
        if (!user) {
          return { data: { user: null }, error: { message: "Invalid token" } };
        }
        return { data: { user }, error: null };
      }),
    },
    from: vi.fn((table: string) => createQueryBuilder(table)),
  },
  createSupabaseUserClient: vi.fn(),
}));

import { createApp } from "../../src/index";
import { STANDARD_WEB_PORTS } from "../../src/modules/scanner/ssrfGuard";
import {
  calculateAssetImpact,
  isHostnameVerified,
} from "../../src/modules/assets/asset.service";

const ADMIN = { id: "11111111-1111-4111-8111-111111111111", email: "admin@acme.test" };
const LEAD = { id: "22222222-2222-4222-8222-222222222222", email: "lead@acme.test" };
const AUDITOR = { id: "33333333-3333-4333-8333-333333333333", email: "auditor@acme.test" };
const OUTSIDER = { id: "44444444-4444-4444-8444-444444444444", email: "out@other.test" };

function seedOrgWithMembers(): string {
  const orgId = crypto.randomUUID();
  store.tables.organizations.push({
    id: orgId,
    name: "Acme Security",
    slug: "acme-sec",
    created_at: new Date().toISOString(),
  });
  store.tables.organization_members.push(
    { id: crypto.randomUUID(), organization_id: orgId, user_id: ADMIN.id, role: "org_admin" },
    { id: crypto.randomUUID(), organization_id: orgId, user_id: LEAD.id, role: "security_lead" },
    { id: crypto.randomUUID(), organization_id: orgId, user_id: AUDITOR.id, role: "auditor" }
  );
  return orgId;
}

describe("M2 Task 3 — Domain Ownership, Org Asset Registry & Scan Persistence API", () => {
  const app = createApp();

  beforeEach(() => {
    resetStore();
    store.usersByToken.set("tok-admin", ADMIN);
    store.usersByToken.set("tok-lead", LEAD);
    store.usersByToken.set("tok-auditor", AUDITOR);
    store.usersByToken.set("tok-outsider", OUTSIDER);
  });

  describe("calculateAssetImpact & isHostnameVerified", () => {
    it("computes peak-biased CIA impact scores and isHighCIA per spec", () => {
      expect(calculateAssetImpact("high", "high", "high")).toEqual({
        ciaImpactScore: 5.0,
        isHighCIA: true,
      });
      expect(calculateAssetImpact("high", "low", "low")).toEqual({
        ciaImpactScore: 3.93,
        isHighCIA: true,
      });
      expect(calculateAssetImpact("medium", "medium", "low")).toEqual({
        ciaImpactScore: 2.73,
        isHighCIA: false,
      });
      expect(calculateAssetImpact("low", "low", "low")).toEqual({
        ciaImpactScore: 1.0,
        isHighCIA: false,
      });
    });

    it("matches exact and parent apex domains while rejecting suffix spoofing", () => {
      expect(isHostnameVerified("example.com", ["example.com"])).toBe(true);
      expect(isHostnameVerified("APP.EXAMPLE.COM.", ["Example.com."])).toBe(true);
      expect(isHostnameVerified("notexample.com", ["example.com"])).toBe(false);
      expect(isHostnameVerified("example.com", [])).toBe(false);
    });
  });

  describe("Domain ownership verification", () => {
    it("registers normalized domains, rejects URLs/IPs/duplicates, and enforces RBAC", async () => {
      const orgId = seedOrgWithMembers();

      // Auditor cannot register domain
      const forbiddenRes = await request(app)
        .post(`/api/v1/orgs/${orgId}/domains`)
        .set("Authorization", "Bearer tok-auditor")
        .send({ domain: "example.com" });
      expect(forbiddenRes.status).toBe(403);

      // URLs and IP literals rejected with 422
      const urlRes = await request(app)
        .post(`/api/v1/orgs/${orgId}/domains`)
        .set("Authorization", "Bearer tok-admin")
        .send({ domain: "https://example.com/path" });
      expect(urlRes.status).toBe(422);

      const ipRes = await request(app)
        .post(`/api/v1/orgs/${orgId}/domains`)
        .set("Authorization", "Bearer tok-admin")
        .send({ domain: "1.1.1.1" });
      expect(ipRes.status).toBe(422);

      const ipv6Res = await request(app)
        .post(`/api/v1/orgs/${orgId}/domains`)
        .set("Authorization", "Bearer tok-admin")
        .send({ domain: "2001:db8::1" });
      expect(ipv6Res.status).toBe(422);

      // Security lead registers normalized domain
      const createRes = await request(app)
        .post(`/api/v1/orgs/${orgId}/domains`)
        .set("Authorization", "Bearer tok-lead")
        .send({ domain: "  EXAMPLE.COM.  " });
      expect(createRes.status).toBe(201);
      expect(createRes.body.domain.domain).toBe("example.com");
      expect(createRes.body.domain.verification_token).toMatch(
        /^assetra-verify=[a-f0-9]{32}$/
      );
      expect(createRes.body.domain.verified_at).toBeNull();

      // Duplicate returns 409 DOMAIN_EXISTS
      const dupRes = await request(app)
        .post(`/api/v1/orgs/${orgId}/domains`)
        .set("Authorization", "Bearer tok-admin")
        .send({ domain: "example.com" });
      expect(dupRes.status).toBe(409);
      expect(dupRes.body.code).toBe("DOMAIN_EXISTS");

      // Auditor can list domains
      const listRes = await request(app)
        .get(`/api/v1/orgs/${orgId}/domains`)
        .set("Authorization", "Bearer tok-auditor");
      expect(listRes.status).toBe(200);
      expect(listRes.body.domains).toHaveLength(1);

      expect(store.tables.audit_logs.some((l) => l.action === "DOMAIN_REGISTERED")).toBe(
        true
      );
    });
  });

  describe("Review Focus #4: Domain-verification gate on asset port scanning & diff persistence", () => {
    it("uses passive_only before verification and passive_plus_ports after TXT verification", async () => {
      const orgId = seedOrgWithMembers();

      // Register domain (unverified initially)
      const domainRes = await request(app)
        .post(`/api/v1/orgs/${orgId}/domains`)
        .set("Authorization", "Bearer tok-admin")
        .send({ domain: "example.com" });
      expect(domainRes.status).toBe(201);
      const { id: domainId, verification_token: token } = domainRes.body.domain;

      // Create asset on subdomain (hostname derived from URL)
      const assetRes = await request(app)
        .post(`/api/v1/orgs/${orgId}/assets`)
        .set("Authorization", "Bearer tok-admin")
        .send({
          name: "Customer Portal",
          asset_type: "web_app",
          url: "https://app.example.com",
          confidentiality: "high",
          integrity: "low",
          availability: "low",
        });
      expect(assetRes.status).toBe(201);
      expect(assetRes.body.asset.hostname).toBe("app.example.com");
      expect(assetRes.body.asset.cia_impact_score).toBe(3.93);
      const assetId = assetRes.body.asset.id;

      // Scan 1 (unverified): must invoke passive_only with findings A & B
      store.scanQueue.push({
        targetUrl: "https://app.example.com",
        resolvedIp: "93.184.216.34",
        scanProfile: "passive_only",
        score: 70,
        summaryCounts: { critical: 0, high: 1, medium: 1, low: 0 },
        observations: {},
        findings: [
          {
            findingType: "HSTS_MISSING",
            controlCode: "CTRL-ENC-TRANSIT",
            severity: "high",
            title: "Missing Strict-Transport-Security Header",
            description: "No HSTS",
            remediationHint: "Enable HSTS",
            evidenceDetail: {},
          },
          {
            findingType: "CSP_MISSING",
            controlCode: "CTRL-WEB-HARDENING",
            severity: "medium",
            title: "Missing Content-Security-Policy Header",
            description: "No CSP",
            remediationHint: "Add CSP",
            evidenceDetail: {},
          },
        ],
        scannedAt: "2026-01-01T10:00:00.000Z",
      });

      const scan1Res = await request(app)
        .post(`/api/v1/orgs/${orgId}/assets/${assetId}/scan`)
        .set("Authorization", "Bearer tok-auditor");
      expect(scan1Res.status).toBe(201);
      expect(scan1Res.body.domainVerified).toBe(false);
      expect(scan1Res.body.scan.scan_profile).toBe("passive_only");
      expect(runPassiveScanMock).toHaveBeenLastCalledWith({
        targetUrl: "https://app.example.com",
        profile: "passive_only",
        allowedPorts: STANDARD_WEB_PORTS,
      });
      expect(scan1Res.body.diff.diffFromScanId).toBeNull();
      expect(scan1Res.body.diff.newFindings).toHaveLength(2);

      // Verify TXT record not found yet -> verified: false
      const verifyMiss = await request(app)
        .post(`/api/v1/orgs/${orgId}/domains/${domainId}/verify`)
        .set("Authorization", "Bearer tok-admin");
      expect(verifyMiss.status).toBe(200);
      expect(verifyMiss.body.verified).toBe(false);
      expect(verifyMiss.body.expectedRecord).toBe(token);

      // Publish matching split TXT record -> verified: true
      store.dnsTxtRecords.set("example.com", [
        [token.slice(0, 18), token.slice(18)],
      ]);
      const verifyHit = await request(app)
        .post(`/api/v1/orgs/${orgId}/domains/${domainId}/verify`)
        .set("Authorization", "Bearer tok-admin");
      expect(verifyHit.status).toBe(200);
      expect(verifyHit.body.verified).toBe(true);
      expect(verifyHit.body.domain.verified_at).toBeTruthy();
      expect(verifyHit.body.domain.verified_by).toBe(ADMIN.id);

      // Scan 2 (now verified via parent apex domain): must invoke passive_plus_ports
      // Finding CSP_MISSING resolved, HSTS_MISSING unchanged, EXPOSED_SSH new
      store.scanQueue.push({
        targetUrl: "https://app.example.com",
        resolvedIp: "93.184.216.34",
        scanProfile: "passive_plus_ports",
        score: 75,
        summaryCounts: { critical: 0, high: 1, medium: 0, low: 1 },
        observations: {
          http: { finalUrl: "https://app.example.com/", statusCode: 200, hops: [] },
          openPorts: [22],
        },
        findings: [
          {
            findingType: "HSTS_MISSING",
            controlCode: "CTRL-ENC-TRANSIT",
            severity: "high",
            title: "Missing Strict-Transport-Security Header",
            description: "No HSTS",
            remediationHint: "Enable HSTS",
            evidenceDetail: {},
          },
          {
            findingType: "EXPOSED_SSH",
            controlCode: "CTRL-NET-EXPOSURE",
            severity: "low",
            title: "Exposed SSH Port (22)",
            description: "SSH port open",
            remediationHint: "Restrict port 22",
            evidenceDetail: { port: 22 },
          },
        ],
        scannedAt: "2026-01-01T11:00:00.000Z",
      });

      const scan2Res = await request(app)
        .post(`/api/v1/orgs/${orgId}/assets/${assetId}/scan`)
        .set("Authorization", "Bearer tok-admin");
      expect(scan2Res.status).toBe(201);
      expect(scan2Res.body.domainVerified).toBe(true);
      expect(scan2Res.body.scan.scan_profile).toBe("passive_plus_ports");
      expect(runPassiveScanMock).toHaveBeenLastCalledWith({
        targetUrl: "https://app.example.com",
        profile: "passive_plus_ports",
      });
      expect(scan2Res.body.diff.diffFromScanId).toBe(scan1Res.body.scan.id);
      expect(scan2Res.body.diff.scoreDelta).toBe(5);
      expect(scan2Res.body.diff.unchangedCount).toBe(1);
      expect(scan2Res.body.diff.newFindings.map((f: { findingType: string }) => f.findingType)).toEqual([
        "EXPOSED_SSH",
      ]);
      expect(
        scan2Res.body.diff.resolvedFindings.map((f: { findingType: string }) => f.findingType)
      ).toEqual(["CSP_MISSING"]);

      // Verify previously open CSP_MISSING was marked resolved in DB
      const resolvedCsp = store.tables.asset_scan_findings.find(
        (f) => f.scan_id === scan1Res.body.scan.id && f.finding_type === "CSP_MISSING"
      );
      expect(resolvedCsp?.status).toBe("resolved");

      // Asset list is enriched with latest_scan (including diff_json) and domain_verified
      const listRes = await request(app)
        .get(`/api/v1/orgs/${orgId}/assets`)
        .set("Authorization", "Bearer tok-auditor");
      expect(listRes.status).toBe(200);
      expect(listRes.body.assets[0].domain_verified).toBe(true);
      expect(listRes.body.assets[0].latest_scan.id).toBe(scan2Res.body.scan.id);
      expect(listRes.body.assets[0].latest_scan.diff_json).toEqual(scan2Res.body.diff);

      const actions = store.tables.audit_logs.map((l) => l.action);
      expect(actions).toContain("DOMAIN_VERIFIED");
      expect(actions).toContain("ASSET_CREATED");
      expect(actions).toContain("ASSET_SCANNED");
    });

    it("ignores spoofed asset.hostname for the port-scan authorization gate", async () => {
      const orgId = seedOrgWithMembers();

      // Verify acme.com for the org
      store.tables.organization_domains.push({
        id: crypto.randomUUID(),
        organization_id: orgId,
        domain: "acme.com",
        verification_token: "assetra-verify=spoof-test",
        verified_at: new Date().toISOString(),
        verified_by: ADMIN.id,
        created_at: new Date().toISOString(),
      });

      // Create asset pointing at an unowned URL while spoofing hostname as acme.com
      const spoofedAssetRes = await request(app)
        .post(`/api/v1/orgs/${orgId}/assets`)
        .set("Authorization", "Bearer tok-admin")
        .send({
          name: "Spoofed Asset",
          asset_type: "web_app",
          url: "https://unowned-victim.example",
          hostname: "acme.com",
          confidentiality: "medium",
          integrity: "medium",
          availability: "medium",
        });
      expect(spoofedAssetRes.status).toBe(201);
      const assetId = spoofedAssetRes.body.asset.id;

      // Scan must STILL run passive_only (domainVerified: false)
      const scanRes = await request(app)
        .post(`/api/v1/orgs/${orgId}/assets/${assetId}/scan`)
        .set("Authorization", "Bearer tok-admin");
      expect(scanRes.status).toBe(201);
      expect(scanRes.body.domainVerified).toBe(false);
      expect(scanRes.body.scan.scan_profile).toBe("passive_only");
      expect(runPassiveScanMock).toHaveBeenLastCalledWith({
        targetUrl: "https://unowned-victim.example",
        profile: "passive_only",
        allowedPorts: STANDARD_WEB_PORTS,
      });

      // List assets also reports domain_verified: false from asset.url
      const listRes = await request(app)
        .get(`/api/v1/orgs/${orgId}/assets`)
        .set("Authorization", "Bearer tok-auditor");
      expect(listRes.status).toBe(200);
      expect(listRes.body.assets[0].domain_verified).toBe(false);
    });

    it("does not resolve prior port-scan findings during a narrower passive_only scan", async () => {
      const orgId = seedOrgWithMembers();
      const assetRes = await request(app)
        .post(`/api/v1/orgs/${orgId}/assets`)
        .set("Authorization", "Bearer tok-admin")
        .send({
          name: "Narrowing Test Asset",
          asset_type: "web_app",
          url: "https://narrow.example.com",
          confidentiality: "high",
          integrity: "medium",
          availability: "low",
        });
      const assetId = assetRes.body.asset.id;

      const priorScanId = crypto.randomUUID();
      store.tables.asset_scans.push({
        id: priorScanId,
        organization_id: orgId,
        asset_id: assetId,
        scan_profile: "passive_plus_ports",
        target_url: "https://narrow.example.com",
        resolved_ip: "93.184.216.34",
        score: 85,
        summary_counts_json: { critical: 0, high: 0, medium: 1, low: 1 },
        observations_json: { openPorts: [22] },
        diff_from_scan_id: null,
        diff_json: null,
        triggered_by: ADMIN.id,
        scanned_at: "2026-01-01T09:00:00.000Z",
      });
      store.tables.asset_scan_findings.push(
        {
          id: crypto.randomUUID(),
          scan_id: priorScanId,
          organization_id: orgId,
          asset_id: assetId,
          control_code: "CTRL-NET-EXPOSURE",
          finding_type: "EXPOSED_SSH",
          severity: "low",
          title: "Exposed SSH Port (22)",
          description: "SSH port open",
          remediation_hint: "Restrict port 22",
          evidence_detail_json: { port: 22 },
          status: "open",
        },
        {
          id: crypto.randomUUID(),
          scan_id: priorScanId,
          organization_id: orgId,
          asset_id: assetId,
          control_code: "CTRL-WEB-HARDENING",
          finding_type: "CSP_MISSING",
          severity: "medium",
          title: "Missing CSP",
          description: "No CSP",
          remediation_hint: "Add CSP",
          evidence_detail_json: {},
          status: "open",
        }
      );

      // Run passive_only scan containing only HSTS_MISSING
      const scanRes = await request(app)
        .post(`/api/v1/orgs/${orgId}/assets/${assetId}/scan`)
        .set("Authorization", "Bearer tok-admin");
      expect(scanRes.status).toBe(201);
      expect(scanRes.body.scan.scan_profile).toBe("passive_only");

      const sshFinding = store.tables.asset_scan_findings.find(
        (f) => f.scan_id === priorScanId && f.finding_type === "EXPOSED_SSH"
      );
      const cspFinding = store.tables.asset_scan_findings.find(
        (f) => f.scan_id === priorScanId && f.finding_type === "CSP_MISSING"
      );
      expect(sshFinding?.status).toBe("open");
      expect(cspFinding?.status).toBe("resolved");
    });
  });

  describe("Review Focus #5: Retired asset lock & URL requirement", () => {
    it("blocks PATCH and POST /scan on retired assets with 409 ASSET_RETIRED while keeping GET /scans readable", async () => {
      const orgId = seedOrgWithMembers();

      const assetRes = await request(app)
        .post(`/api/v1/orgs/${orgId}/assets`)
        .set("Authorization", "Bearer tok-admin")
        .send({
          name: "Legacy Portal",
          asset_type: "web_app",
          url: "https://legacy.example.com",
          confidentiality: "medium",
          integrity: "medium",
          availability: "low",
        });
      const assetId = assetRes.body.asset.id;

      // Update CIA while active -> recomputes score (high=5, medium=3, low=1 => peak 5*0.6 + avg 3*0.4 = 4.2)
      const patchActive = await request(app)
        .patch(`/api/v1/orgs/${orgId}/assets/${assetId}`)
        .set("Authorization", "Bearer tok-lead")
        .send({ confidentiality: "high" });
      expect(patchActive.status).toBe(200);
      expect(patchActive.body.asset.cia_impact_score).toBe(4.2);

      // Run one scan while active
      const scanRes = await request(app)
        .post(`/api/v1/orgs/${orgId}/assets/${assetId}/scan`)
        .set("Authorization", "Bearer tok-admin");
      expect(scanRes.status).toBe(201);

      // Retire asset
      const retireRes = await request(app)
        .post(`/api/v1/orgs/${orgId}/assets/${assetId}/retire`)
        .set("Authorization", "Bearer tok-admin");
      expect(retireRes.status).toBe(200);
      expect(retireRes.body.asset.status).toBe("retired");

      // PATCH on retired -> 409 ASSET_RETIRED
      const patchRetired = await request(app)
        .patch(`/api/v1/orgs/${orgId}/assets/${assetId}`)
        .set("Authorization", "Bearer tok-admin")
        .send({ name: "Renamed" });
      expect(patchRetired.status).toBe(409);
      expect(patchRetired.body.code).toBe("ASSET_RETIRED");

      // POST /scan on retired -> 409 ASSET_RETIRED
      const scanRetired = await request(app)
        .post(`/api/v1/orgs/${orgId}/assets/${assetId}/scan`)
        .set("Authorization", "Bearer tok-admin");
      expect(scanRetired.status).toBe(409);
      expect(scanRetired.body.code).toBe("ASSET_RETIRED");

      // GET /scans on retired -> 200 with history intact
      const historyRes = await request(app)
        .get(`/api/v1/orgs/${orgId}/assets/${assetId}/scans`)
        .set("Authorization", "Bearer tok-auditor");
      expect(historyRes.status).toBe(200);
      expect(historyRes.body.scans).toHaveLength(1);
      expect(historyRes.body.scans[0].id).toBe(scanRes.body.scan.id);

      // Filter by status
      const retiredList = await request(app)
        .get(`/api/v1/orgs/${orgId}/assets?status=retired`)
        .set("Authorization", "Bearer tok-auditor");
      expect(retiredList.status).toBe(200);
      expect(retiredList.body.assets).toHaveLength(1);

      const activeList = await request(app)
        .get(`/api/v1/orgs/${orgId}/assets?status=active`)
        .set("Authorization", "Bearer tok-auditor");
      expect(activeList.status).toBe(200);
      expect(activeList.body.assets).toHaveLength(0);

      // Asset without URL returns 400 ASSET_URL_REQUIRED
      const dbAsset = await request(app)
        .post(`/api/v1/orgs/${orgId}/assets`)
        .set("Authorization", "Bearer tok-admin")
        .send({
          name: "Internal DB",
          asset_type: "database",
          confidentiality: "high",
          integrity: "high",
          availability: "high",
        });
      const noUrlScan = await request(app)
        .post(`/api/v1/orgs/${orgId}/assets/${dbAsset.body.asset.id}/scan`)
        .set("Authorization", "Bearer tok-admin");
      expect(noUrlScan.status).toBe(400);
      expect(noUrlScan.body.code).toBe("ASSET_URL_REQUIRED");
    });
  });

  describe("Standalone Quick-Scan API (/api/v1/scanner)", () => {
    it("enforces auth and org membership, forces passive_only, reads scan, and attaches a new or existing asset", async () => {
      const orgId = seedOrgWithMembers();

      // Pre-verify domain to prove quick-scan STILL forces passive_only
      store.tables.organization_domains.push({
        id: crypto.randomUUID(),
        organization_id: orgId,
        domain: "verified.example.com",
        verification_token: "assetra-verify=abc",
        verified_at: new Date().toISOString(),
        verified_by: ADMIN.id,
        created_at: new Date().toISOString(),
      });

      // Unauthenticated -> 401
      const unauthRes = await request(app)
        .post("/api/v1/scanner/quick-scan")
        .send({ url: "https://verified.example.com", organization_id: orgId });
      expect(unauthRes.status).toBe(401);

      // Non-member -> 403 ORG_ACCESS_DENIED
      const outsiderRes = await request(app)
        .post("/api/v1/scanner/quick-scan")
        .set("Authorization", "Bearer tok-outsider")
        .send({ url: "https://verified.example.com", organization_id: orgId });
      expect(outsiderRes.status).toBe(403);
      expect(outsiderRes.body.code).toBe("ORG_ACCESS_DENIED");

      // Valid member quick-scan -> ALWAYS passive_only even on verified domain
      const quickRes = await request(app)
        .post("/api/v1/scanner/quick-scan")
        .set("Authorization", "Bearer tok-auditor")
        .send({ url: "https://verified.example.com", organization_id: orgId });
      expect(quickRes.status).toBe(201);
      expect(quickRes.body.scan.asset_id).toBeNull();
      expect(quickRes.body.scan.scan_profile).toBe("passive_only");
      expect(runPassiveScanMock).toHaveBeenLastCalledWith({
        targetUrl: "https://verified.example.com",
        profile: "passive_only",
      });
      const scanId = quickRes.body.scan.id;

      // Outsider cannot read scan
      const readDenied = await request(app)
        .get(`/api/v1/scanner/scans/${scanId}`)
        .set("Authorization", "Bearer tok-outsider");
      expect(readDenied.status).toBe(403);

      // Member can read scan + findings
      const readOk = await request(app)
        .get(`/api/v1/scanner/scans/${scanId}`)
        .set("Authorization", "Bearer tok-auditor");
      expect(readOk.status).toBe(200);
      expect(readOk.body.scan.id).toBe(scanId);
      expect(readOk.body.findings).toHaveLength(1);

      // Auditor cannot attach asset -> 403 INSUFFICIENT_ROLE
      const attachDenied = await request(app)
        .post(`/api/v1/scanner/scans/${scanId}/attach-asset`)
        .set("Authorization", "Bearer tok-auditor")
        .send({
          name: "Verified Site",
          confidentiality: "high",
          integrity: "medium",
          availability: "low",
        });
      expect(attachDenied.status).toBe(403);
      expect(attachDenied.body.code).toBe("INSUFFICIENT_ROLE");

      // Security lead creates and attaches new asset
      const attachOk = await request(app)
        .post(`/api/v1/scanner/scans/${scanId}/attach-asset`)
        .set("Authorization", "Bearer tok-lead")
        .send({
          name: "Verified Site",
          confidentiality: "high",
          integrity: "medium",
          availability: "low",
        });
      expect(attachOk.status).toBe(201);
      expect(attachOk.body.asset.hostname).toBe("verified.example.com");
      expect(attachOk.body.asset.asset_type).toBe("web_app");
      expect(attachOk.body.scan.asset_id).toBe(attachOk.body.asset.id);

      const attachedFindings = store.tables.asset_scan_findings.filter(
        (f) => f.scan_id === scanId
      );
      expect(attachedFindings[0].asset_id).toBe(attachOk.body.asset.id);

      // Attach another quick-scan to an existing active asset
      const quickRes2 = await request(app)
        .post("/api/v1/scanner/quick-scan")
        .set("Authorization", "Bearer tok-admin")
        .send({ url: "https://verified.example.com", organization_id: orgId });
      expect(quickRes2.status).toBe(201);
      const attachExisting = await request(app)
        .post(`/api/v1/scanner/scans/${quickRes2.body.scan.id}/attach-asset`)
        .set("Authorization", "Bearer tok-admin")
        .send({ existing_asset_id: attachOk.body.asset.id });
      expect(attachExisting.status).toBe(201);
      expect(attachExisting.body.asset.id).toBe(attachOk.body.asset.id);
      expect(attachExisting.body.scan.asset_id).toBe(attachOk.body.asset.id);

      // Missing scan -> 404
      const missingRes = await request(app)
        .get("/api/v1/scanner/scans/99999999-9999-4999-8999-999999999999")
        .set("Authorization", "Bearer tok-admin");
      expect(missingRes.status).toBe(404);
      expect(missingRes.body.code).toBe("SCAN_NOT_FOUND");
    });
  });
});
