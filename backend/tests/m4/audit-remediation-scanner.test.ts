import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import type { ClientRequest, IncomingMessage } from "node:http";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "../../src/middleware/errorHandler";
import {
  parentDomainCandidates,
  probeDnsHygiene,
} from "../../src/modules/scanner/analyzers/dns.analyzer";
import type { ScanExecutionResult } from "../../src/modules/scanner/scanner.service";
import {
  getEffectivePort,
  pinnedFetch,
  resolveAndValidateUrl,
  STANDARD_WEB_PORTS,
  type PinnedRequestFn,
} from "../../src/modules/scanner/ssrfGuard";

type Row = Record<string, unknown>;

interface Filter {
  type: "eq" | "in" | "is" | "not_is";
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
  simulateConcurrentAttach: false,
}));

const runPassiveScanMock = vi.hoisted(() =>
  vi.fn(
    async (input: {
      targetUrl: string;
      profile: string;
      allowedPorts?: ReadonlySet<number>;
    }): Promise<ScanExecutionResult> => {
      await resolveAndValidateUrl(
        input.targetUrl,
        async () => [{ address: "93.184.216.34", family: 4 }],
        input.allowedPorts ? { allowedPorts: input.allowedPorts } : undefined
      );
      return {
        targetUrl: input.targetUrl,
        resolvedIp: "93.184.216.34",
        scanProfile: input.profile as ScanExecutionResult["scanProfile"],
        score: 100,
        summaryCounts: { critical: 0, high: 0, medium: 0, low: 0 },
        observations: {},
        findings: [],
        scannedAt: new Date().toISOString(),
      };
    }
  )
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
  store.simulateConcurrentAttach = false;
  runPassiveScanMock.mockClear();
}

function matchesFilters(row: Row, filters: Filter[]): boolean {
  return filters.every((f) => {
    const value = row[f.col];
    if (f.type === "eq") return value === f.val;
    if (f.type === "in") return Array.isArray(f.val) && f.val.includes(value);
    if (f.type === "is") return value === f.val;
    if (f.type === "not_is") return value !== f.val;
    return false;
  });
}

function createQueryBuilder(table: string) {
  let operation: "select" | "insert" | "update" | "delete" = "select";
  let payload: Row | Row[] | null = null;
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
        const inserted: Row = {
          id: crypto.randomUUID(),
          created_at: new Date().toISOString(),
          ...item,
        };
        rows.push(inserted);
        insertedRows.push({ ...inserted });
      }
      if (cardinality === "single" || cardinality === "maybeSingle") {
        return { data: insertedRows[0] ?? null, error: null, count: null };
      }
      return { data: insertedRows, error: null, count: insertedRows.length };
    }

    if (
      operation === "update" &&
      table === "asset_scans" &&
      store.simulateConcurrentAttach
    ) {
      store.simulateConcurrentAttach = false;
      for (const row of rows) {
        if (row.asset_id === null) {
          row.asset_id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
        }
      }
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

    const result = matched.map((r) => ({ ...r }));
    if (cardinality === "single") {
      if (result.length !== 1) {
        return {
          data: null,
          error: { message: `Expected 1 row, got ${result.length}` },
          count: null,
        };
      }
      return { data: result[0], error: null, count: null };
    }
    if (cardinality === "maybeSingle") {
      return { data: result[0] ?? null, error: null, count: null };
    }
    return { data: result, error: null, count: result.length };
  };

  const builder = {
    select(_cols?: string) {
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
    order() {
      return builder;
    },
    limit() {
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
import * as actualScannerService from "../../src/modules/scanner/scanner.service";

const ADMIN = { id: "11111111-1111-4111-8111-111111111111", email: "admin@acme.test" };

function seedOrg(): string {
  const orgId = crypto.randomUUID();
  store.tables.organizations.push({
    id: orgId,
    name: "Acme Security",
    slug: "acme-sec",
    created_at: new Date().toISOString(),
  });
  store.tables.organization_members.push({
    id: crypto.randomUUID(),
    organization_id: orgId,
    user_id: ADMIN.id,
    role: "org_admin",
  });
  return orgId;
}

function createMockRequestFn(
  handler: (url: URL) => {
    statusCode: number;
    headers?: Record<string, string | string[] | undefined>;
  }
) {
  const calls: URL[] = [];
  const requestFn: PinnedRequestFn = (url, _options, callback) => {
    calls.push(url);
    const req = new EventEmitter() as ClientRequest;
    req.setTimeout = (() => req) as unknown as ClientRequest["setTimeout"];
    req.destroy = (() => req) as unknown as ClientRequest["destroy"];
    req.end = (() => {
      const result = handler(url);
      const res = new EventEmitter() as IncomingMessage;
      res.statusCode = result.statusCode;
      res.headers = result.headers ?? {};
      res.destroyed = false;
      res.readableEnded = false;
      res.destroy = (() => {
        res.destroyed = true;
        res.emit("close");
        return res;
      }) as unknown as IncomingMessage["destroy"];
      queueMicrotask(() => {
        callback(res);
        if (!res.destroyed) {
          res.readableEnded = true;
          res.emit("end");
        }
      });
      return req;
    }) as unknown as ClientRequest["end"];
    return req;
  };
  return { requestFn, calls };
}

function dnsErr(code: string): NodeJS.ErrnoException {
  const err = new Error(code) as NodeJS.ErrnoException;
  err.code = code;
  return err;
}

describe("Audit remediation — Scanner, Ports & DNS Hardening", () => {
  const app = createApp();

  beforeEach(() => {
    resetStore();
    store.usersByToken.set("tok-admin", ADMIN);
  });

  describe("High #1 — attach-asset prevents re-attaching an already-attached scan", () => {
    it("rejects already-attached scan with 409 SCAN_ALREADY_ATTACHED without mutating DB or creating orphan assets", async () => {
      const orgId = seedOrg();
      const asset1Id = crypto.randomUUID();
      const asset2Id = crypto.randomUUID();
      const scanId = crypto.randomUUID();

      store.tables.organization_assets.push(
        {
          id: asset1Id,
          organization_id: orgId,
          name: "Asset One",
          asset_type: "web_app",
          url: "https://example.com/",
          hostname: "example.com",
          status: "active",
          confidentiality: "medium",
          integrity: "medium",
          availability: "medium",
          cia_impact_score: 3,
        },
        {
          id: asset2Id,
          organization_id: orgId,
          name: "Asset Two",
          asset_type: "web_app",
          url: "https://example.com/",
          hostname: "example.com",
          status: "active",
          confidentiality: "medium",
          integrity: "medium",
          availability: "medium",
          cia_impact_score: 3,
        }
      );

      store.tables.asset_scans.push({
        id: scanId,
        organization_id: orgId,
        asset_id: asset1Id,
        scan_profile: "passive_only",
        target_url: "https://example.com/",
        resolved_ip: "93.184.216.34",
        score: 90,
        summary_counts_json: { critical: 0, high: 0, medium: 1, low: 0 },
        observations_json: {},
        diff_from_scan_id: null,
        diff_json: null,
        triggered_by: ADMIN.id,
        scanned_at: new Date().toISOString(),
      });

      // Attempt re-attach via creating a new asset
      const newAssetAttempt = await request(app)
        .post(`/api/v1/scanner/scans/${scanId}/attach-asset`)
        .set("Authorization", "Bearer tok-admin")
        .send({
          name: "Orphan Candidate",
          confidentiality: "high",
          integrity: "medium",
          availability: "low",
        });

      expect(newAssetAttempt.status).toBe(409);
      expect(newAssetAttempt.body.code).toBe("SCAN_ALREADY_ATTACHED");
      expect(store.tables.organization_assets).toHaveLength(2);
      expect(store.tables.asset_scans[0].asset_id).toBe(asset1Id);
      expect(store.tables.audit_logs).toHaveLength(0);

      // Attempt re-attach via existing_asset_id
      const existingAssetAttempt = await request(app)
        .post(`/api/v1/scanner/scans/${scanId}/attach-asset`)
        .set("Authorization", "Bearer tok-admin")
        .send({ existing_asset_id: asset2Id });

      expect(existingAssetAttempt.status).toBe(409);
      expect(existingAssetAttempt.body.code).toBe("SCAN_ALREADY_ATTACHED");
      expect(store.tables.asset_scans[0].asset_id).toBe(asset1Id);
      expect(store.tables.audit_logs).toHaveLength(0);
    });

    it("returns 409 SCAN_ALREADY_ATTACHED if a concurrent request attaches the scan first", async () => {
      const orgId = seedOrg();
      const assetId = crypto.randomUUID();
      const scanId = crypto.randomUUID();

      store.tables.organization_assets.push({
        id: assetId,
        organization_id: orgId,
        name: "Asset One",
        asset_type: "web_app",
        url: "https://example.com/",
        hostname: "example.com",
        status: "active",
        confidentiality: "medium",
        integrity: "medium",
        availability: "medium",
        cia_impact_score: 3,
      });

      store.tables.asset_scans.push({
        id: scanId,
        organization_id: orgId,
        asset_id: null,
        scan_profile: "passive_only",
        target_url: "https://example.com/",
        resolved_ip: "93.184.216.34",
        score: 90,
        summary_counts_json: { critical: 0, high: 0, medium: 1, low: 0 },
        observations_json: {},
        diff_from_scan_id: null,
        diff_json: null,
        triggered_by: ADMIN.id,
        scanned_at: new Date().toISOString(),
      });

      store.simulateConcurrentAttach = true;

      const res = await request(app)
        .post(`/api/v1/scanner/scans/${scanId}/attach-asset`)
        .set("Authorization", "Bearer tok-admin")
        .send({ existing_asset_id: assetId });

      expect(res.status).toBe(409);
      expect(res.body.code).toBe("SCAN_ALREADY_ATTACHED");
      expect(store.tables.audit_logs).toHaveLength(0);
    });

    it("cleans up newly created asset when a concurrent attach wins the race", async () => {
      const orgId = seedOrg();
      const scanId = crypto.randomUUID();

      store.tables.asset_scans.push({
        id: scanId,
        organization_id: orgId,
        asset_id: null,
        scan_profile: "passive_only",
        target_url: "https://example.com/",
        resolved_ip: "93.184.216.34",
        score: 90,
        summary_counts_json: { critical: 0, high: 0, medium: 1, low: 0 },
        observations_json: {},
        diff_from_scan_id: null,
        diff_json: null,
        triggered_by: ADMIN.id,
        scanned_at: new Date().toISOString(),
      });

      store.simulateConcurrentAttach = true;

      const res = await request(app)
        .post(`/api/v1/scanner/scans/${scanId}/attach-asset`)
        .set("Authorization", "Bearer tok-admin")
        .send({
          name: "Race Asset",
          confidentiality: "medium",
          integrity: "medium",
          availability: "medium",
        });

      expect(res.status).toBe(409);
      expect(res.body.code).toBe("SCAN_ALREADY_ATTACHED");
      expect(store.tables.organization_assets).toHaveLength(0);
    });
  });

  describe("Medium #9 — Non-standard port restrictions", () => {
    it("getEffectivePort resolves default and explicit ports", () => {
      expect(getEffectivePort(new URL("http://example.com/"))).toBe(80);
      expect(getEffectivePort(new URL("https://example.com/"))).toBe(443);
      expect(getEffectivePort(new URL("http://example.com:8080/"))).toBe(8080);
      expect(getEffectivePort(new URL("https://example.com:8443/"))).toBe(8443);
      expect(getEffectivePort(new URL("http://example.com:3306/"))).toBe(3306);
      expect([...STANDARD_WEB_PORTS]).toEqual([80, 443, 8080, 8443]);
    });

    it("resolveAndValidateUrl blocks non-standard port when allowedPorts is provided", async () => {
      const dnsLookupFn = vi.fn(async () => [{ address: "93.184.216.34", family: 4 }]);

      await expect(
        resolveAndValidateUrl("http://example.com:3306/", dnsLookupFn, {
          allowedPorts: STANDARD_WEB_PORTS,
        })
      ).rejects.toMatchObject({
        name: "AppError",
        statusCode: 403,
        code: "PORT_REQUIRES_VERIFIED_DOMAIN",
      });
      expect(dnsLookupFn).not.toHaveBeenCalled();

      const ok = await resolveAndValidateUrl("https://example.com:8443/", dnsLookupFn, {
        allowedPorts: STANDARD_WEB_PORTS,
      });
      expect(ok.pinnedIp).toBe("93.184.216.34");
    });

    it("quick-scan rejects :3306 on unverified domain, allows :8443 on unverified, and allows :3306 on verified domain", async () => {
      const orgId = seedOrg();

      const blockedRes = await request(app)
        .post("/api/v1/scanner/quick-scan")
        .set("Authorization", "Bearer tok-admin")
        .send({ url: "http://example.com:3306", organization_id: orgId });

      expect(blockedRes.status).toBe(403);
      expect(blockedRes.body.code).toBe("PORT_REQUIRES_VERIFIED_DOMAIN");

      const ssrfBlockedRes = await request(app)
        .post("/api/v1/scanner/quick-scan")
        .set("Authorization", "Bearer tok-admin")
        .send({ url: "http://127.0.0.1:3306", organization_id: orgId });

      expect(ssrfBlockedRes.status).toBe(400);
      expect(ssrfBlockedRes.body.code).toBe("SSRF_BLOCKED");

      const allowedStandardRes = await request(app)
        .post("/api/v1/scanner/quick-scan")
        .set("Authorization", "Bearer tok-admin")
        .send({ url: "https://example.com:8443", organization_id: orgId });

      expect(allowedStandardRes.status).toBe(201);
      expect(runPassiveScanMock).toHaveBeenLastCalledWith({
        targetUrl: "https://example.com:8443",
        profile: "passive_only",
        allowedPorts: STANDARD_WEB_PORTS,
      });

      // Verify example.com
      store.tables.organization_domains.push({
        id: crypto.randomUUID(),
        organization_id: orgId,
        domain: "example.com",
        verification_token: "assetra-verify=ok",
        verified_at: new Date().toISOString(),
        verified_by: ADMIN.id,
        created_at: new Date().toISOString(),
      });

      const verifiedPortRes = await request(app)
        .post("/api/v1/scanner/quick-scan")
        .set("Authorization", "Bearer tok-admin")
        .send({ url: "http://verified.example.com:3306", organization_id: orgId });

      expect(verifiedPortRes.status).toBe(201);
      expect(verifiedPortRes.body.scan.scan_profile).toBe("passive_only");
      expect(runPassiveScanMock).toHaveBeenLastCalledWith({
        targetUrl: "http://verified.example.com:3306",
        profile: "passive_only",
      });
    });

    it("pinnedFetch rejects redirect from http://example.com:80 to http://example.com:3306 when allowedPorts is set", async () => {
      const dnsLookupFn = vi.fn(async () => [{ address: "93.184.216.34", family: 4 }]);
      const { requestFn, calls } = createMockRequestFn(() => ({
        statusCode: 302,
        headers: { Location: "http://example.com:3306/admin" },
      }));

      await expect(
        pinnedFetch("http://example.com:80/", {
          dnsLookupFn,
          requestFn,
          allowedPorts: STANDARD_WEB_PORTS,
        })
      ).rejects.toMatchObject({
        name: "AppError",
        statusCode: 403,
        code: "PORT_REQUIRES_VERIFIED_DOMAIN",
      });

      expect(calls).toHaveLength(1);
      expect(calls[0].href).toBe("http://example.com/");
    });

    it("runPassiveScan rethrows PORT_REQUIRES_VERIFIED_DOMAIN instead of swallowing it", async () => {
      const actual = await vi.importActual<typeof actualScannerService>(
        "../../src/modules/scanner/scanner.service"
      );

      await expect(
        actual.runPassiveScan({
          targetUrl: "http://example.com/",
          profile: "passive_only",
          allowedPorts: STANDARD_WEB_PORTS,
          deps: {
            resolveTarget: vi.fn().mockResolvedValue({
              url: new URL("http://example.com/"),
              hostname: "example.com",
              pinnedIp: "93.184.216.34",
              family: 4,
            }),
            fetchTarget: vi
              .fn()
              .mockRejectedValue(
                new AppError(403, "PORT_REQUIRES_VERIFIED_DOMAIN", "blocked port")
              ),
            probeTls: vi.fn().mockResolvedValue({ available: false, error: "skip" }),
            probeHttpRedirect: vi.fn().mockResolvedValue({
              httpProbedUrl: "http://example.com/",
              finalUrl: "http://example.com/",
              hops: ["http://example.com/"],
              statusCode: 200,
            }),
            probeDnsHygiene: vi.fn().mockResolvedValue({
              resolved: true,
              txtRecords: [],
              dmarcRecords: [],
              caaRecords: [],
            }),
          },
        })
      ).rejects.toMatchObject({
        statusCode: 403,
        code: "PORT_REQUIRES_VERIFIED_DOMAIN",
      });
    });
  });

  describe("Medium #11 — DNS parent-domain fallback", () => {
    it("parentDomainCandidates walks up while staying above TLDs and 2-level public suffixes", () => {
      expect(parentDomainCandidates("www.github.com")).toEqual([
        "www.github.com",
        "github.com",
      ]);
      expect(parentDomainCandidates("WWW.GitHub.COM.")).toEqual([
        "www.github.com",
        "github.com",
      ]);
      expect(parentDomainCandidates("a.b.shop.co.uk")).toEqual([
        "a.b.shop.co.uk",
        "b.shop.co.uk",
        "shop.co.uk",
      ]);
      expect(parentDomainCandidates("github.com")).toEqual(["github.com"]);
      expect(parentDomainCandidates("a.b.example.co.uk")).toEqual([
        "a.b.example.co.uk",
        "b.example.co.uk",
        "example.co.uk",
      ]);
    });

    it("inherits SPF, DMARC, and CAA from parent domain (www.github.com -> github.com)", async () => {
      const resolveTxtFn = vi.fn(async (name: string): Promise<string[][]> => {
        if (name === "www.github.com") return [["verification=abc"]];
        if (name === "github.com") return [["v=spf1 include:_spf.example ~all"]];
        if (name === "_dmarc.www.github.com") throw dnsErr("ENOTFOUND");
        if (name === "_dmarc.github.com") return [["v=DMARC1; p=reject"]];
        throw dnsErr("ENOTFOUND");
      });

      const resolveCaaFn = vi.fn(async (name: string): Promise<unknown[]> => {
        if (name === "www.github.com") throw dnsErr("ENODATA");
        if (name === "github.com") return [{ critical: 0, issue: "digicert.com" }];
        throw dnsErr("ENOTFOUND");
      });

      const obs = await probeDnsHygiene("www.github.com", 1000, {
        lookupFn: vi.fn(async () => [{ address: "140.82.121.4", family: 4 }]),
        resolveTxtFn,
        resolveCaaFn,
      });

      expect(obs.resolved).toBe(true);
      expect(obs.txtRecords).toEqual(["v=spf1 include:_spf.example ~all"]);
      expect(obs.dmarcRecords).toEqual(["v=DMARC1; p=reject"]);
      expect(obs.caaRecords).toEqual([{ critical: 0, issue: "digicert.com" }]);
      expect(obs.answered).toEqual({ txt: true, dmarc: true, caa: true });
    });

    it("stops at example.co.uk for a.b.example.co.uk and never queries co.uk", async () => {
      const queriedTxt: string[] = [];
      const queriedCaa: string[] = [];

      const obs = await probeDnsHygiene("a.b.example.co.uk", 1000, {
        lookupFn: vi.fn(async () => [{ address: "93.184.216.34", family: 4 }]),
        resolveTxtFn: vi.fn(async (name: string) => {
          queriedTxt.push(name);
          throw dnsErr("ENOTFOUND");
        }),
        resolveCaaFn: vi.fn(async (name: string) => {
          queriedCaa.push(name);
          return [];
        }),
      });

      expect(queriedTxt).not.toContain("co.uk");
      expect(queriedTxt).not.toContain("_dmarc.co.uk");
      expect(queriedCaa).not.toContain("co.uk");
      expect(queriedCaa).toEqual([
        "a.b.example.co.uk",
        "b.example.co.uk",
        "example.co.uk",
      ]);
      expect(obs.answered).toEqual({ txt: true, dmarc: true, caa: true });
    });

    it("marks answered.* = false when parent lookup times out or returns SERVFAIL", async () => {
      const obs = await probeDnsHygiene("www.example.com", 1000, {
        lookupFn: vi.fn(async () => [{ address: "93.184.216.34", family: 4 }]),
        resolveTxtFn: vi.fn(async (name: string) => {
          if (name === "www.example.com") return [["google-site-verification=1"]];
          if (name === "_dmarc.www.example.com") throw dnsErr("ENOTFOUND");
          throw dnsErr("ESERVFAIL");
        }),
        resolveCaaFn: vi.fn(async (name: string) => {
          if (name === "www.example.com") throw dnsErr("ENODATA");
          throw dnsErr("ETIMEOUT");
        }),
      });

      expect(obs.resolved).toBe(true);
      expect(obs.txtRecords).toEqual(["google-site-verification=1"]);
      expect(obs.dmarcRecords).toEqual([]);
      expect(obs.caaRecords).toEqual([]);
      expect(obs.answered).toEqual({ txt: false, dmarc: false, caa: false });
    });
  });
});
