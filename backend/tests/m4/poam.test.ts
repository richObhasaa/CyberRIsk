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
  failInsertTables: new Set<string>(),
  failAuditActions: new Set<string>(),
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

  // Return copies like a real database does, so later updates never rewrite rows a caller already holds.
  const one = (rows: Row[]) => {
    const data = rows.map((row) => structuredClone(row));
    return pick(data);
  };

  const pick = (data: Row[]) =>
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
      if (store.failInsertTables.has(table)) {
        return { data: null, error: { message: `insert into ${table} failed` } };
      }
      const items = Array.isArray(payload) ? payload : [payload!];
      if (table === "audit_logs" && items.some((i) => store.failAuditActions.has(String(i.action)))) {
        return { data: null, error: { message: "audit insert failed" } };
      }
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
import { classifyRiskTier } from "../../src/engine/risk.engine";
import {
  computeDueDate,
  isPoamGenerationMissing,
} from "../../src/modules/poam/poam.service";
import type { ResolvedTarget } from "../../src/modules/scanner/ssrfGuard";

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG_ID = "99999999-9999-4999-8999-999999999999";
const ADMIN_ID = "21111111-1111-4111-8111-111111111111";
const LEAD_ID = "22222222-2222-4222-8222-222222222222";
const CONTRIB_ID = "33333333-3333-4333-8333-333333333333";
const CONTRIB2_ID = "33333333-3333-4333-8333-333333333334";
const AUDITOR_ID = "44444444-4444-4444-8444-444444444444";
const OUTSIDER_ID = "55555555-5555-4555-8555-555555555555";
const FRAMEWORK_ID = "aaaa0000-0000-4000-8000-000000000001";
const DOMAIN_PR_ID = "bbbb0000-0000-4000-8000-000000000002";
const REQ_1_ID = "cccc0000-0000-4000-8000-000000000001";
const CTRL_1_ID = "dddd0000-0000-4000-8000-000000000001";
const ASSET_1_ID = "eeee0000-0000-4000-8000-000000000001";

const HOST_URL = "https://portal.acme.test/";
const SUMMARY = "Finalized after review of all evidence.";

const CLEAN_HEADERS: Record<string, string> = {
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "Content-Security-Policy": "default-src 'self'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "geolocation=()",
};

const ALL_ANSWERED = { txt: true, dmarc: true, caa: true };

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
        : { available: true, protocol: "TLSv1.3", authorized: true, daysRemaining: 120 },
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
    probeExposedPorts: async () => (state === "exposed" ? [5432, 3306] : []),
  };
}

function seedBase() {
  const tokens: Array<[string, string]> = [
    ["admin-tok", ADMIN_ID],
    ["lead-tok", LEAD_ID],
    ["contrib-tok", CONTRIB_ID],
    ["contrib2-tok", CONTRIB2_ID],
    ["auditor-tok", AUDITOR_ID],
    ["outsider-tok", OUTSIDER_ID],
  ];
  for (const [token, id] of tokens) {
    store.usersByToken.set(token, { id, email: `${id}@assetra.io` });
  }
  ensureTable("organizations").push(
    { id: ORG_ID, name: "Acme Corp", slug: "acme-corp" },
    { id: OTHER_ORG_ID, name: "Other Corp", slug: "other-corp" }
  );
  ensureTable("organization_members").push(
    { organization_id: ORG_ID, user_id: ADMIN_ID, role: "org_admin", audience_tag: null },
    { organization_id: ORG_ID, user_id: LEAD_ID, role: "security_lead", audience_tag: null },
    { organization_id: ORG_ID, user_id: CONTRIB_ID, role: "contributor", audience_tag: null },
    { organization_id: ORG_ID, user_id: CONTRIB2_ID, role: "contributor", audience_tag: null },
    { organization_id: ORG_ID, user_id: AUDITOR_ID, role: "auditor", audience_tag: null },
    { organization_id: OTHER_ORG_ID, user_id: OUTSIDER_ID, role: "org_admin", audience_tag: null }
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
  ensureTable("controls").push({
    id: CTRL_1_ID,
    code: "CTRL-NET-EXPOSURE",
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
const poamBase = `/api/v1/orgs/${ORG_ID}/poam`;

describe("computeDueDate", () => {
  it("adds 15/30/90/180 days to the finalized date for critical/high/medium/low", () => {
    const finalizedAt = "2026-03-31T23:30:00.000Z";
    expect(computeDueDate("critical", finalizedAt)).toBe("2026-04-15");
    expect(computeDueDate("high", finalizedAt)).toBe("2026-04-30");
    expect(computeDueDate("medium", finalizedAt)).toBe("2026-06-29");
    expect(computeDueDate("low", finalizedAt)).toBe("2026-09-27");
  });

  it("handles month and leap-year boundaries", () => {
    expect(computeDueDate("critical", "2028-02-20T00:00:00.000Z")).toBe("2028-03-06");
    expect(computeDueDate("low", "2026-12-24T12:00:00.000Z")).toBe("2027-06-22");
  });
});

describe("POA&M generation, permissions and re-verification", () => {
  const app = createApp();
  createApp();

  beforeEach(() => {
    for (const key of Object.keys(store.tables)) delete store.tables[key];
    store.usersByToken.clear();
    store.failInsertTables.clear();
    store.failAuditActions.clear();
    seedBase();
    setSite("exposed");
  });

  async function scan(site: SiteState) {
    setSite(site);
    const res = await request(app)
      .post(`/api/v1/orgs/${ORG_ID}/assets/${ASSET_1_ID}/scan`)
      .set(auth("lead-tok"));
    expect(res.status).toBe(201);
    return res;
  }

  async function finalizePeriod(period: { start: string; end: string }) {
    const created = await request(app)
      .post(`/api/v1/orgs/${ORG_ID}/assessments`)
      .set(auth("lead-tok"))
      .send({
        title: `Assessment ${period.start}`,
        framework_code: "nist_csf_2",
        period_start: period.start,
        period_end: period.end,
        target_maturity_default: 3.0,
      });
    expect(created.status).toBe(201);
    const id = created.body.assessment.id as string;
    const base = `/api/v1/orgs/${ORG_ID}/assessments/${id}`;
    const claim = await request(app)
      .put(`${base}/controls/${CTRL_1_ID}`)
      .set(auth("lead-tok"))
      .send({ claimed_maturity: 2 });
    expect(claim.status).toBe(200);
    expect((await request(app).post(`${base}/submit`).set(auth("lead-tok"))).status).toBe(200);
    expect(
      (
        await request(app)
          .post(`${base}/review`)
          .set(auth("auditor-tok"))
          .send({
            control_reviews: [{ control_id: CTRL_1_ID, auditor_review_status: "approved" }],
          })
      ).status
    ).toBe(200);
    const finalized = await request(app)
      .post(`${base}/finalize`)
      .set(auth("auditor-tok"))
      .send({ auditor_summary: SUMMARY });
    expect(finalized.status).toBe(200);
    return id;
  }

  const P1 = { start: "2026-01-01", end: "2026-03-31" };
  const P2 = { start: "2026-04-01", end: "2026-06-30" };

  const items = () => ensureTable("poam_items");
  const findingItem = () => items().find((i) => i.scan_finding_id) as Row;
  const controlItem = () => items().find((i) => i.control_assessment_id) as Row;
  const auditActions = () => ensureTable("audit_logs").map((r) => r.action);

  async function patch(token: string, id: unknown, body: Record<string, unknown>) {
    return request(app).patch(`${poamBase}/${String(id)}`).set(auth(token)).send(body);
  }

  async function setStatus(id: unknown, status: string) {
    const row = items().find((i) => i.id === id) as Row;
    row.status = status;
  }

  describe("generation on finalize", () => {
    it("creates a control gap item and one deduplicated item per finding type, and no duplicates for period 2", async () => {
      await scan("exposed");
      const a1 = await finalizePeriod(P1);

      expect(items()).toHaveLength(2);
      const control = controlItem();
      const residual = ensureTable("control_assessments").find(
        (r) => r.assessment_id === a1 && r.control_id === CTRL_1_ID
      )!.residual_score as number;
      expect(control.priority).toBe(classifyRiskTier(Number(residual)).toLowerCase());
      expect(control.status).toBe("open");
      expect(control.assessment_id).toBe(a1);

      const finding = findingItem();
      expect(finding.priority).toBe("critical");
      expect(finding.asset_id).toBe(ASSET_1_ID);
      expect(String(finding.description)).toContain("3306");
      expect(String(finding.description)).toContain("5432");
      const stored = ensureTable("asset_scan_findings").find((f) => f.id === finding.scan_finding_id);
      expect(stored?.finding_type).toBe("EXPOSED_DB_PORT");

      const finalizedDate = String(
        ensureTable("assessments").find((a) => a.id === a1)!.finalized_at
      ).slice(0, 10);
      expect(finding.due_date).toBe(computeDueDate("critical", `${finalizedDate}T00:00:00.000Z`));
      expect(auditActions()).toContain("POAM_GENERATED");

      await finalizePeriod(P2);
      expect(items()).toHaveLength(2);
      const generated = ensureTable("audit_logs").filter((r) => r.action === "POAM_GENERATED");
      expect(generated).toHaveLength(2);
      expect((generated[1].after_json as Record<string, number>).createdCount).toBe(0);
      expect((generated[1].after_json as Record<string, number>).skippedDuplicates).toBe(2);
    });

    it("registers the finalize hook only once even when createApp is called repeatedly", async () => {
      await scan("exposed");
      await finalizePeriod(P1);
      expect(ensureTable("audit_logs").filter((r) => r.action === "POAM_GENERATED")).toHaveLength(1);
    });

    it("creates a new item in a later period once the earlier one is no longer active", async () => {
      await scan("exposed");
      await finalizePeriod(P1);
      const item = findingItem();
      await setStatus(item.id, "accepted_risk");
      await finalizePeriod(P2);
      const forFinding = items().filter((i) => i.scan_finding_id);
      expect(forFinding).toHaveLength(2);
    });

    it("never fails the finalize when generation breaks, records it, and generate repairs it", async () => {
      await scan("exposed");
      store.failInsertTables.add("poam_items");
      const a1 = await finalizePeriod(P1);
      expect(items()).toHaveLength(0);
      expect(auditActions()).toContain("POAM_GENERATION_FAILED");
      expect(await isPoamGenerationMissing(ORG_ID, a1)).toBe(true);

      store.failInsertTables.clear();
      const bad = await request(app)
        .post(`${poamBase}/generate`)
        .set(auth("contrib-tok"))
        .send({ assessment_id: a1 });
      expect(bad.status).toBe(403);

      const res = await request(app)
        .post(`${poamBase}/generate`)
        .set(auth("lead-tok"))
        .send({ assessment_id: a1 });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        success: true,
        createdCount: 2,
        skippedDuplicates: 0,
        alreadyGenerated: false,
      });
      expect(await isPoamGenerationMissing(ORG_ID, a1)).toBe(false);

      const again = await request(app)
        .post(`${poamBase}/generate`)
        .set(auth("lead-tok"))
        .send({ assessment_id: a1 });
      expect(again.body).toMatchObject({
        createdCount: 0,
        skippedDuplicates: 0,
        alreadyGenerated: true,
      });
      expect(items()).toHaveLength(2);
      expect(ensureTable("audit_logs").filter((r) => r.action === "POAM_GENERATED")).toHaveLength(1);
    });

    it("reports generation as missing when every audit write for it fails, and /generate repairs it", async () => {
      await scan("exposed");
      store.failInsertTables.add("poam_items");
      store.failAuditActions.add("POAM_GENERATED");
      store.failAuditActions.add("POAM_GENERATION_FAILED");
      const a1 = await finalizePeriod(P1);
      expect(auditActions()).not.toContain("POAM_GENERATION_FAILED");
      expect(await isPoamGenerationMissing(ORG_ID, a1)).toBe(true);

      store.failInsertTables.clear();
      store.failAuditActions.clear();
      const res = await request(app)
        .post(`${poamBase}/generate`)
        .set(auth("lead-tok"))
        .send({ assessment_id: a1 });
      expect(res.body).toMatchObject({ createdCount: 2, alreadyGenerated: false });
      expect(await isPoamGenerationMissing(ORG_ID, a1)).toBe(false);
    });

    it("is false for assessments that are not finalized or unknown", async () => {
      const created = await request(app)
        .post(`/api/v1/orgs/${ORG_ID}/assessments`)
        .set(auth("lead-tok"))
        .send({
          title: "Draft",
          framework_code: "nist_csf_2",
          period_start: P1.start,
          period_end: P1.end,
          target_maturity_default: 3.0,
        });
      expect(await isPoamGenerationMissing(ORG_ID, created.body.assessment.id)).toBe(false);
      expect(await isPoamGenerationMissing(ORG_ID, crypto.randomUUID())).toBe(false);
    });

    it("does not recreate a closed problem when /generate is called again for a later period", async () => {
      await scan("exposed");
      await finalizePeriod(P1);
      const a2 = await finalizePeriod(P2);
      expect(items()).toHaveLength(2);
      for (const item of items()) item.status = "remediated";

      const res = await request(app)
        .post(`${poamBase}/generate`)
        .set(auth("lead-tok"))
        .send({ assessment_id: a2 });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ createdCount: 0, skippedDuplicates: 0, alreadyGenerated: true });
      expect(items()).toHaveLength(2);
      expect(ensureTable("audit_logs").filter((r) => r.action === "POAM_GENERATED")).toHaveLength(2);
    });

    it("creates no duplicates when items were inserted but POAM_GENERATED could not be written", async () => {
      await scan("exposed");
      store.failAuditActions.add("POAM_GENERATED");
      const a1 = await finalizePeriod(P1);
      expect(items()).toHaveLength(2);
      expect(await isPoamGenerationMissing(ORG_ID, a1)).toBe(true);

      store.failAuditActions.clear();
      const res = await request(app)
        .post(`${poamBase}/generate`)
        .set(auth("lead-tok"))
        .send({ assessment_id: a1 });
      expect(res.body).toMatchObject({ createdCount: 0, skippedDuplicates: 2, alreadyGenerated: false });
      expect(items()).toHaveLength(2);
      expect(await isPoamGenerationMissing(ORG_ID, a1)).toBe(false);
    });

    it("writes POAM_GENERATED even when nothing is created", async () => {
      await scan("healthy");
      const created = await request(app)
        .post(`/api/v1/orgs/${ORG_ID}/assessments`)
        .set(auth("lead-tok"))
        .send({
          title: "Clean",
          framework_code: "nist_csf_2",
          period_start: P1.start,
          period_end: P1.end,
          target_maturity_default: 1.0,
        });
      const id = created.body.assessment.id as string;
      const base = `/api/v1/orgs/${ORG_ID}/assessments/${id}`;
      await request(app).put(`${base}/controls/${CTRL_1_ID}`).set(auth("lead-tok")).send({ claimed_maturity: 1 });
      await request(app).post(`${base}/submit`).set(auth("lead-tok"));
      await request(app)
        .post(`${base}/review`)
        .set(auth("auditor-tok"))
        .send({
          control_reviews: [{ control_id: CTRL_1_ID, auditor_review_status: "approved" }],
        });
      const fin = await request(app)
        .post(`${base}/finalize`)
        .set(auth("auditor-tok"))
        .send({ auditor_summary: SUMMARY });
      expect(fin.status).toBe(200);
      expect(items()).toHaveLength(0);
      expect(auditActions()).toContain("POAM_GENERATED");
    });

    it("rejects /generate for an assessment that is not finalized or not in the org", async () => {
      const created = await request(app)
        .post(`/api/v1/orgs/${ORG_ID}/assessments`)
        .set(auth("lead-tok"))
        .send({
          title: "Draft",
          framework_code: "nist_csf_2",
          period_start: P1.start,
          period_end: P1.end,
          target_maturity_default: 3.0,
        });
      const id = created.body.assessment.id as string;
      const res = await request(app)
        .post(`${poamBase}/generate`)
        .set(auth("lead-tok"))
        .send({ assessment_id: id });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe("ASSESSMENT_NOT_FINALIZED");

      const missing = await request(app)
        .post(`${poamBase}/generate`)
        .set(auth("lead-tok"))
        .send({ assessment_id: crypto.randomUUID() });
      expect(missing.status).toBe(404);
    });
  });

  describe("listing", () => {
    it("returns enriched items and supports filters", async () => {
      await scan("exposed");
      const a1 = await finalizePeriod(P1);
      await patch("lead-tok", findingItem().id, { owner_user_id: CONTRIB_ID });

      const res = await request(app).get(poamBase).set(auth("contrib2-tok"));
      expect(res.status).toBe(200);
      expect(res.body.items).toHaveLength(2);
      const finding = res.body.items.find((i: Row) => i.finding);
      expect(finding).toMatchObject({
        scan_backed: true,
        owner_user_id: CONTRIB_ID,
        priority: "critical",
        status: "open",
        asset: { id: ASSET_1_ID, name: "Customer Portal" },
        finding: { finding_type: "EXPOSED_DB_PORT", severity: "critical" },
        control: null,
      });
      const control = res.body.items.find((i: Row) => i.control);
      expect(control.control).toMatchObject({ id: CTRL_1_ID, code: "CTRL-NET-EXPOSURE", title: "Network exposure" });
      expect(control.scan_backed).toBe(false);

      const byOwner = await request(app).get(`${poamBase}?owner_user_id=${CONTRIB_ID}`).set(auth("lead-tok"));
      expect(byOwner.body.items).toHaveLength(1);
      const byPriority = await request(app).get(`${poamBase}?priority=critical&status=open`).set(auth("lead-tok"));
      expect(byPriority.body.items.every((i: Row) => i.priority === "critical")).toBe(true);
      const byAssessment = await request(app).get(`${poamBase}?assessment_id=${a1}`).set(auth("lead-tok"));
      expect(byAssessment.body.items).toHaveLength(2);
      const none = await request(app).get(`${poamBase}?assessment_id=${crypto.randomUUID()}`).set(auth("lead-tok"));
      expect(none.body.items).toHaveLength(0);
      const bad = await request(app).get(`${poamBase}?status=nope`).set(auth("lead-tok"));
      expect(bad.status).toBe(422);
    });

    it("lists more than one page of rows and never leaks another organization", async () => {
      await scan("exposed");
      await finalizePeriod(P1);
      for (let i = 0; i < 12; i++) {
        items().push({
          id: crypto.randomUUID(),
          organization_id: ORG_ID,
          assessment_id: crypto.randomUUID(),
          title: `Extra ${i}`,
          description: "x",
          priority: "low",
          status: "open",
          created_at: new Date().toISOString(),
        });
      }
      items().push({
        id: crypto.randomUUID(),
        organization_id: OTHER_ORG_ID,
        assessment_id: crypto.randomUUID(),
        title: "Foreign",
        description: "x",
        priority: "low",
        status: "open",
        created_at: new Date().toISOString(),
      });
      const res = await request(app).get(poamBase).set(auth("lead-tok"));
      expect(res.body.items).toHaveLength(14);

      const outsider = await request(app).get(poamBase).set(auth("outsider-tok"));
      expect(outsider.status).toBe(403);
    });
  });

  describe("PATCH permissions", () => {
    it("blocks accepted_risk for everyone but org_admin, and validates the reason", async () => {
      await scan("exposed");
      await finalizePeriod(P1);
      const id = controlItem().id;
      const reason = "Business owner accepts the residual exposure for Q2.";

      for (const token of ["auditor-tok", "lead-tok", "contrib-tok"]) {
        const res = await patch(token, id, { status: "accepted_risk", acceptance_reason: reason });
        expect(res.status).toBe(403);
      }
      const empty = await patch("admin-tok", id, { status: "accepted_risk", acceptance_reason: "" });
      expect(empty.status).toBe(422);
      const missing = await patch("admin-tok", id, { status: "accepted_risk" });
      expect(missing.status).toBe(422);
      const short = await patch("admin-tok", id, { status: "accepted_risk", acceptance_reason: "   too short  " });
      expect(short.status).toBe(422);
      expect(controlItem().status).toBe("open");

      const ok = await patch("admin-tok", id, { status: "accepted_risk", acceptance_reason: `  ${reason}  ` });
      expect(ok.status).toBe(200);
      expect(ok.body.item).toMatchObject({ status: "accepted_risk", accepted_by: ADMIN_ID, acceptance_reason: reason });
      expect(ok.body.item.resolved_at).toBeTruthy();
      expect(ok.body.item.resolved_by).toBeNull();
      const log = ensureTable("audit_logs").find(
        (r) => r.action === "POAM_STATUS_CHANGED" && r.entity_id === id
      );
      expect(log?.actor_user_id).toBe(ADMIN_ID);
      expect(log?.before_json).toMatchObject({ status: "open" });
      expect(log?.after_json).toMatchObject({ status: "accepted_risk", acceptance_reason: reason });

      const again = await patch("admin-tok", id, { due_date: "2027-01-01" });
      expect(again.status).toBe(409);
      expect(again.body.code).toBe("INVALID_STATUS_TRANSITION");
    });

    it("lets leads and admins assign owners (members only) and change due dates", async () => {
      await scan("exposed");
      await finalizePeriod(P1);
      const id = controlItem().id;

      const ok = await patch("lead-tok", id, { owner_user_id: CONTRIB_ID, due_date: "2026-12-31" });
      expect(ok.status).toBe(200);
      expect(ok.body.item).toMatchObject({ owner_user_id: CONTRIB_ID, due_date: "2026-12-31" });
      expect(ensureTable("audit_logs").some((r) => r.action === "POAM_UPDATED" && r.entity_id === id)).toBe(true);

      const stranger = await patch("lead-tok", id, { owner_user_id: OUTSIDER_ID });
      expect(stranger.status).toBe(422);
      const unassign = await patch("admin-tok", id, { owner_user_id: null });
      expect(unassign.status).toBe(200);
      expect(unassign.body.item.owner_user_id).toBeNull();

      const empty = await patch("lead-tok", id, {});
      expect(empty.status).toBe(422);
      const unknown = await patch("lead-tok", id, { priority: "low" });
      expect(unknown.status).toBe(422);
      const missing = await patch("lead-tok", crypto.randomUUID(), { due_date: "2026-12-31" });
      expect(missing.status).toBe(404);
      const malformed = await patch("lead-tok", "not-a-uuid", { due_date: "2026-12-31" });
      expect(malformed.status).toBe(422);
    });

    it("limits contributors to status changes on their own items", async () => {
      await scan("exposed");
      await finalizePeriod(P1);
      const id = controlItem().id;
      await patch("lead-tok", id, { owner_user_id: CONTRIB_ID });

      expect((await patch("contrib2-tok", id, { status: "in_progress" })).status).toBe(403);
      expect((await patch("contrib-tok", id, { due_date: "2027-01-01" })).status).toBe(403);
      expect((await patch("contrib-tok", id, { owner_user_id: CONTRIB2_ID })).status).toBe(403);
      expect((await patch("contrib-tok", id, { status: "remediated", resolution_note: "x".repeat(20) })).status).toBe(403);

      const started = await patch("contrib-tok", id, { status: "in_progress" });
      expect(started.status).toBe(200);
      expect(started.body.item.status).toBe("in_progress");
      const ready = await patch("contrib-tok", id, { status: "pending_reverify" });
      expect(ready.body.item.status).toBe("pending_reverify");
      const back = await patch("contrib-tok", id, { status: "in_progress" });
      expect(back.body.item.status).toBe("in_progress");
    });

    it("enforces the transition table", async () => {
      await scan("exposed");
      await finalizePeriod(P1);
      const id = controlItem().id;
      const note = "Fix verified in production by the auditor.";

      const skip = await patch("lead-tok", id, { status: "remediated", resolution_note: note });
      expect(skip.status).toBe(403);
      const openToRemediated = await patch("auditor-tok", id, { status: "remediated", resolution_note: note });
      expect(openToRemediated.status).toBe(409);
      expect(openToRemediated.body.code).toBe("INVALID_STATUS_TRANSITION");
      const toOpen = await patch("lead-tok", id, { status: "open" });
      expect(toOpen.status).toBe(409);
    });

    it("lets only an auditor sign off pending_reverify with a note of 15+ characters", async () => {
      await scan("exposed");
      await finalizePeriod(P1);
      const id = controlItem().id;
      await setStatus(id, "pending_reverify");

      expect((await patch("auditor-tok", id, { status: "remediated" })).status).toBe(422);
      expect(
        (await patch("auditor-tok", id, { status: "remediated", resolution_note: "  short  " })).status
      ).toBe(422);
      expect((await patch("auditor-tok", id, { owner_user_id: CONTRIB_ID })).status).toBe(403);
      expect((await patch("auditor-tok", id, { status: "in_progress" })).status).toBe(403);
      expect((await patch("admin-tok", id, { status: "remediated", resolution_note: "x".repeat(20) })).status).toBe(403);

      const note = "Control tested and fixed on 2026-04-02.";
      const ok = await patch("auditor-tok", id, { status: "remediated", resolution_note: note });
      expect(ok.status).toBe(200);
      expect(ok.body.item).toMatchObject({
        status: "remediated",
        resolution_note: note,
        resolved_by: AUDITOR_ID,
      });
      expect(ok.body.item.resolved_at).toBeTruthy();
      const log = ensureTable("audit_logs").find(
        (r) => r.action === "POAM_STATUS_CHANGED" && r.entity_id === id
      );
      expect(log?.after_json).toMatchObject({ status: "remediated", resolution_note: note });
    });

    it("rejects a reason field that does not belong to the requested status", async () => {
      await scan("exposed");
      await finalizePeriod(P1);
      const res = await patch("lead-tok", controlItem().id, {
        status: "in_progress",
        acceptance_reason: "a perfectly long reason text",
      });
      expect(res.status).toBe(422);
    });

    it("answers 404 for an item of another organization", async () => {
      const foreign = crypto.randomUUID();
      items().push({
        id: foreign,
        organization_id: OTHER_ORG_ID,
        assessment_id: crypto.randomUUID(),
        title: "Foreign",
        description: "x",
        priority: "low",
        status: "open",
      });
      expect((await patch("admin-tok", foreign, { due_date: "2027-01-01" })).status).toBe(404);
      const rev = await request(app).post(`${poamBase}/${foreign}/reverify`).set(auth("admin-tok"));
      expect(rev.status).toBe(404);
    });
  });

  describe("reverify", () => {
    async function setup() {
      await scan("exposed");
      await finalizePeriod(P1);
      const id = findingItem().id as string;
      return { id, path: `${poamBase}/${id}/reverify` };
    }

    it("keeps the item open and reports the remaining finding when it is still present", async () => {
      const { id, path } = await setup();
      await setStatus(id, "pending_reverify");
      setSite("exposed");
      const res = await request(app).post(path).set(auth("lead-tok"));
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        success: true,
        verified: false,
        inconclusive: false,
        remainingFinding: { finding_type: "EXPOSED_DB_PORT", severity: "critical" },
      });
      expect(res.body.item.status).toBe("in_progress");
      expect(res.body.scan.id).toBeTruthy();

      const stays = await request(app).post(path).set(auth("lead-tok"));
      expect(stays.body.item.status).toBe("in_progress");
      expect(stays.body.verified).toBe(false);
      expect(items().find((i) => i.id === id)!.reverified_scan_id ?? null).toBeNull();
    });

    it("closes the item with the scan id when the finding is gone and the scan was conclusive", async () => {
      const { id, path } = await setup();
      await setStatus(id, "in_progress");
      setSite("healthy");
      const res = await request(app).post(path).set(auth("auditor-tok"));
      expect(res.status).toBe(200);
      expect(res.body.verified).toBe(true);
      expect(res.body.inconclusive).toBe(false);
      expect(res.body.item.status).toBe("remediated");
      expect(res.body.item.reverified_scan_id).toBe(res.body.scan.id);
      expect(res.body.item.resolved_at).toBeTruthy();
      expect(res.body.item.resolution_note).toBeNull();
      const log = ensureTable("audit_logs").find(
        (r) => r.action === "POAM_STATUS_CHANGED" && r.entity_id === id
      );
      expect(log?.before_json).toMatchObject({ status: "in_progress" });
      expect(log?.after_json).toMatchObject({ status: "remediated", reverified_scan_id: res.body.scan.id });
    });

    it("does not close the item when the scan could not check the finding", async () => {
      const { id, path } = await setup();
      await setStatus(id, "pending_reverify");
      setSite("outage");
      const res = await request(app).post(path).set(auth("admin-tok"));
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ verified: false, inconclusive: true });
      expect(typeof res.body.message).toBe("string");
      expect(res.body.item.status).toBe("pending_reverify");
      expect(items().find((i) => i.id === id)!.status).toBe("pending_reverify");
    });

    it("only allows scan-backed items and the roles allowed to trigger a scan", async () => {
      const { id, path } = await setup();
      const control = controlItem().id;
      const manual = await request(app).post(`${poamBase}/${control}/reverify`).set(auth("lead-tok"));
      expect(manual.status).toBe(422);
      expect(manual.body.code).toBe("POAM_NOT_SCAN_BACKED");

      expect((await request(app).post(path).set(auth("contrib-tok"))).status).toBe(403);
      await patch("lead-tok", id, { owner_user_id: CONTRIB_ID });
      setSite("healthy");
      const own = await request(app).post(path).set(auth("contrib-tok"));
      expect(own.status).toBe(200);
      expect(own.body.verified).toBe(true);

      const done = await request(app).post(path).set(auth("lead-tok"));
      expect(done.status).toBe(409);
      expect(done.body.code).toBe("INVALID_STATUS_TRANSITION");
    });
  });
});
