import crypto from "crypto";
import fs from "fs";
import path from "path";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;

interface Filter {
  type: "eq" | "in" | "neq" | "gte" | "lt";
  col: string;
  val: unknown;
}

const store = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  usersByToken: new Map<string, { id: string; email: string }>(),
  failInsertTables: new Set<string>(),
}));

function ensureTable(table: string): Row[] {
  if (!store.tables[table]) store.tables[table] = [];
  return store.tables[table];
}

function matchesFilters(row: Row, filters: Filter[]): boolean {
  return filters.every((f) => {
    const value = row[f.col];
    if (f.type === "eq") return value === f.val;
    if (f.type === "in") return Array.isArray(f.val) && f.val.includes(value);
    if (f.type === "neq") return value !== f.val;
    if (f.type === "gte") return value !== null && value !== undefined && String(value) >= String(f.val);
    return value !== null && value !== undefined && String(value) < String(f.val);
  });
}

const MAX_ROWS = 50;

const CHILD_TABLES = [
  "assessment_editors",
  "assessment_asset_snapshots",
  "assessment_domain_results",
  "control_assessments",
  "poam_items",
];

function createQueryBuilder(table: string) {
  let operation: "select" | "insert" | "upsert" | "update" | "delete" = "select";
  let payload: Row | Row[] | null = null;
  let upsertConflictCols: string[] = [];
  let upsertIgnoreDuplicates = false;
  let orderBy: { col: string; ascending: boolean } | null = null;
  let limitCount: number | null = null;
  let rangeWindow: { from: number; to: number } | null = null;
  let countMode = false;
  let headOnly = false;
  let cardinality: "many" | "single" | "maybeSingle" = "many";
  const filters: Filter[] = [];

  const pick = (data: Row[]) =>
    cardinality === "single"
      ? data.length === 1
        ? { data: data[0], error: null }
        : { data: null, error: { message: "Expected single row" } }
      : cardinality === "maybeSingle"
        ? { data: data[0] ?? null, error: null }
        : { data, error: null };

  const one = (rows: Row[]) => pick(rows.map((row) => structuredClone(row)));

  const execute = async () => {
    const rows = ensureTable(table);

    if (operation === "insert") {
      if (store.failInsertTables.has(table)) {
        return { data: null, error: { message: `insert into ${table} failed` } };
      }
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
      if (table === "assessments") {
        const ids = new Set(deleted.map((row) => row.id));
        for (const child of CHILD_TABLES) {
          store.tables[child] = ensureTable(child).filter((row) => !ids.has(row.assessment_id));
        }
      }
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
    const total = result.length;
    if (rangeWindow) result = result.slice(rangeWindow.from, rangeWindow.to + 1);
    else result = result.slice(0, limitCount ?? MAX_ROWS);
    if (countMode) {
      return { data: headOnly ? null : result.map((row) => structuredClone(row)), count: total, error: null };
    }
    return one(result);
  };

  const builder: Record<string, unknown> = {
    select: (_cols?: string, opts?: { count?: string; head?: boolean }) => {
      if (opts?.count) {
        countMode = true;
        headOnly = opts.head === true;
      }
      return builder;
    },
    insert: (data: Row | Row[]) => {
      operation = "insert";
      payload = data;
      return builder;
    },
    upsert: (data: Row | Row[], opts?: { onConflict?: string; ignoreDuplicates?: boolean }) => {
      operation = "upsert";
      payload = data;
      upsertConflictCols = opts?.onConflict ? opts.onConflict.split(",").map((c) => c.trim()) : [];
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
    neq: (col: string, val: unknown) => {
      filters.push({ type: "neq", col, val });
      return builder;
    },
    gte: (col: string, val: unknown) => {
      filters.push({ type: "gte", col, val });
      return builder;
    },
    lt: (col: string, val: unknown) => {
      filters.push({ type: "lt", col, val });
      return builder;
    },
    range: (from: number, to: number) => {
      rangeWindow = { from, to };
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

import { createApp } from "../../src/index";
import { buildExecutiveSummary } from "../../src/modules/reports/executive-summary";

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG_ID = "99999999-9999-4999-8999-999999999999";
const ADMIN_ID = "21111111-1111-4111-8111-111111111111";
const LEAD_ID = "22222222-2222-4222-8222-222222222222";
const AUDITOR_ID = "44444444-4444-4444-8444-444444444444";
const OUTSIDER_ID = "55555555-5555-4555-8555-555555555555";
const FRAMEWORK_ID = "aaaa0000-0000-4000-8000-000000000001";
const OTHER_FRAMEWORK_ID = "aaaa0000-0000-4000-8000-000000000002";
const ASSET_1_ID = "eeee0000-0000-4000-8000-000000000001";
const ASSET_2_ID = "eeee0000-0000-4000-8000-000000000002";
const ASSET_3_ID = "eeee0000-0000-4000-8000-000000000003";
const OTHER_ASSET_ID = "eeee0000-0000-4000-8000-000000000009";
const SCAN_1_ID = "ffff0000-0000-4000-8000-000000000001";
const SCAN_2_ID = "ffff0000-0000-4000-8000-000000000002";

const DOMAINS = [
  { code: "GV", name: "Govern" },
  { code: "ID", name: "Identify" },
  { code: "PR", name: "Protect" },
  { code: "DE", name: "Detect" },
  { code: "RS", name: "Respond" },
  { code: "RC", name: "Recover" },
].map((d, i) => ({
  ...d,
  domainId: `bbbb0000-0000-4000-8000-00000000000${i + 1}`,
  reqId: `cccc0000-0000-4000-8000-00000000000${i + 1}`,
  controlId: `dddd0000-0000-4000-8000-00000000000${i + 1}`,
  controlCode: `CTL-${d.code}`,
}));

const ctl = (code: string) => DOMAINS.find((d) => d.code === code)!.controlId;

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
const base = `/api/v1/orgs/${ORG_ID}`;

function seedBase() {
  for (const [token, id] of [
    ["admin-tok", ADMIN_ID],
    ["lead-tok", LEAD_ID],
    ["auditor-tok", AUDITOR_ID],
    ["outsider-tok", OUTSIDER_ID],
  ] as Array<[string, string]>) {
    store.usersByToken.set(token, { id, email: `${id}@assetra.io` });
  }
  ensureTable("organizations").push(
    { id: ORG_ID, name: "Acme Corp", slug: "acme-corp" },
    { id: OTHER_ORG_ID, name: "Other Corp", slug: "other-corp" }
  );
  ensureTable("organization_members").push(
    { organization_id: ORG_ID, user_id: ADMIN_ID, role: "org_admin", audience_tag: null },
    { organization_id: ORG_ID, user_id: LEAD_ID, role: "security_lead", audience_tag: null },
    { organization_id: ORG_ID, user_id: AUDITOR_ID, role: "auditor", audience_tag: null },
    { organization_id: OTHER_ORG_ID, user_id: OUTSIDER_ID, role: "org_admin", audience_tag: null }
  );
  ensureTable("frameworks").push(
    { id: FRAMEWORK_ID, code: "nist_csf_2", name: "NIST CSF 2.0", version: "2.0", is_active: true },
    { id: OTHER_FRAMEWORK_ID, code: "iso_27001", name: "ISO 27001", version: "2022", is_active: true }
  );
  for (const [i, d] of DOMAINS.entries()) {
    ensureTable("framework_domains").push({
      id: d.domainId,
      framework_id: FRAMEWORK_ID,
      code: d.code,
      name: d.name,
      sort_order: i + 1,
    });
    ensureTable("framework_requirements").push({
      id: d.reqId,
      domain_id: d.domainId,
      code: `${d.code}.XX-01`,
      title: `${d.name} requirement`,
      description: null,
    });
    ensureTable("controls").push({
      id: d.controlId,
      code: d.controlCode,
      title: `${d.name} control`,
      plain_question: `Is ${d.name} in place?`,
      audience_tag: "technical",
      applicable_asset_types: ["web_app"],
      scoping_tags: [],
      rubric_json: {},
      weight: 1.0,
      default_target_maturity: 3.0,
    });
    ensureTable("control_framework_mappings").push({
      control_id: d.controlId,
      requirement_id: d.reqId,
    });
  }
  const asset = (id: string, name: string, orgId: string, status = "active") => ({
    id,
    organization_id: orgId,
    name,
    asset_type: "web_app",
    url: `https://${name.toLowerCase().replace(/\s+/g, "-")}.acme.test`,
    hostname: `${name.toLowerCase().replace(/\s+/g, "-")}.acme.test`,
    owner: "Platform",
    location: "us-east-1",
    environment: "prod",
    confidentiality: "high",
    integrity: "high",
    availability: "high",
    cia_impact_score: 5.0,
    status,
  });
  ensureTable("organization_assets").push(
    asset(ASSET_1_ID, "Customer Portal", ORG_ID),
    asset(ASSET_2_ID, "Legacy Server", ORG_ID),
    asset(OTHER_ASSET_ID, "Other Asset", OTHER_ORG_ID)
  );
  const scan = (id: string, assetId: string, orgId: string, score: number, at: string) => ({
    id,
    organization_id: orgId,
    asset_id: assetId,
    scan_profile: "passive_only",
    target_url: "https://x.acme.test",
    resolved_ip: "93.184.216.34",
    score,
    summary_counts_json: {},
    observations_json: {},
    diff_from_scan_id: null,
    diff_json: null,
    triggered_by: LEAD_ID,
    scanned_at: at,
  });
  ensureTable("asset_scans").push(
    scan(SCAN_1_ID, ASSET_1_ID, ORG_ID, 65, "2026-02-15T12:00:00.000Z"),
    scan(SCAN_2_ID, ASSET_2_ID, ORG_ID, 55, "2026-02-16T12:00:00.000Z")
  );
}

function addFinding(
  id: string,
  controlCode: string,
  type: string,
  severity: string,
  title: string,
  scanId = SCAN_1_ID,
  assetId = ASSET_1_ID
) {
  ensureTable("asset_scan_findings").push({
    id,
    scan_id: scanId,
    organization_id: ORG_ID,
    asset_id: assetId,
    control_code: controlCode,
    finding_type: type,
    severity,
    title,
    description: `${title} description`,
    remediation_hint: `Fix ${type}`,
    evidence_detail_json: {},
    status: "open",
  });
}

const F_TLS = "a1111111-1111-4111-8111-111111111111";
const F_HSTS = "a2222222-2222-4222-8222-222222222222";
const F_TXT = "a3333333-3333-4333-8333-333333333333";

function seedFindings() {
  addFinding(F_TLS, "CTL-PR", "weak_tls", "high", "Weak TLS configuration");
  addFinding(F_HSTS, "CTL-DE", "no_hsts", "high", "Missing HSTS header");
  addFinding(F_TXT, "CTL-GV", "no_security_txt", "medium", "Missing security.txt");
}

const SUMMARY = "Finalized after review of all evidence.";

async function createAssessment(body: Record<string, unknown>) {
  return request(app)
    .post(`${base}/assessments`)
    .set(auth("lead-tok"))
    .send({
      title: "Assessment",
      framework_code: "nist_csf_2",
      period_start: "2026-01-01",
      period_end: "2026-03-31",
      target_maturity_default: 3.0,
      ...body,
    });
}

async function put(assessmentId: string, controlId: string, body: Record<string, unknown>) {
  return request(app)
    .put(`${base}/assessments/${assessmentId}/controls/${controlId}`)
    .set(auth("lead-tok"))
    .send(body);
}

async function runAudit(): Promise<string> {
  const created = await createAssessment({ asset_ids: [ASSET_1_ID] });
  expect(created.status).toBe(201);
  const id = created.body.assessment.id as string;
  expect((await put(id, ctl("GV"), { claimed_maturity: 2 })).status).toBe(200);
  expect((await put(id, ctl("ID"), { claimed_maturity: 1 })).status).toBe(200);
  expect((await put(id, ctl("PR"), { claimed_maturity: 2 })).status).toBe(200);
  expect((await put(id, ctl("DE"), { claimed_maturity: 4 })).status).toBe(200);
  expect((await put(id, ctl("RS"), { claimed_maturity: 3 })).status).toBe(200);
  expect(
    (await put(id, ctl("RC"), { is_applicable: false, na_justification: "Not applicable to our business" }))
      .status
  ).toBe(200);
  const submit = await request(app).post(`${base}/assessments/${id}/submit`).set(auth("lead-tok"));
  expect(submit.status).toBe(200);
  const review = await request(app)
    .post(`${base}/assessments/${id}/review`)
    .set(auth("auditor-tok"))
    .send({
      control_reviews: DOMAINS.map((d) =>
        d.code === "GV"
          ? {
              control_id: d.controlId,
              auditor_review_status: "approved",
              auditor_override_maturity: 4,
              auditor_override_reason: "Verified through management attestations",
            }
          : { control_id: d.controlId, auditor_review_status: "approved" }
      ),
    });
  expect(review.status).toBe(200);
  const fin = await request(app)
    .post(`${base}/assessments/${id}/finalize`)
    .set(auth("auditor-tok"))
    .send({ auditor_summary: SUMMARY });
  expect(fin.status).toBe(200);
  return id;
}

const getReport = (id: string, token = "lead-tok") =>
  request(app).get(`${base}/assessments/${id}/report`).set(auth(token));

const app = createApp();

beforeEach(() => {
  for (const key of Object.keys(store.tables)) delete store.tables[key];
  store.usersByToken.clear();
  store.failInsertTables.clear();
  seedBase();
  seedFindings();
});

describe("buildExecutiveSummary", () => {
  const domain = (code: string, gap: number | null) => ({
    code,
    name: `Name ${code}`,
    avgEffective: gap === null ? null : 3 - gap,
    avgTarget: gap === null ? null : 3,
    gap,
  });
  const empty = {
    riskTier: "LOW" as const,
    overallMaturity: 3.5,
    overallResidualRisk: 4.2,
    domains: [],
    openFindings: [],
    overrideCount: 0,
    conflictCount: 0,
  };

  it("reads correctly with zero gaps, no findings and no overrides", () => {
    const text = buildExecutiveSummary({ ...empty, domains: [domain("GV", 0), domain("ID", 0)] });
    expect(text).toContain("No domain is below its target maturity");
    expect(text).toContain("no open high or critical scan findings");
    expect(text).toContain("No auditor overrides or evidence conflicts");
    expect(text).toContain("LOW");
  });

  it("uses singular wording for one gap and one finding", () => {
    const text = buildExecutiveSummary({
      ...empty,
      riskTier: "HIGH",
      domains: [domain("GV", 0), domain("ID", 1.5)],
      openFindings: [{ severity: "critical", title: "Open database port", assetName: "Portal" }],
    });
    expect(text).toContain("1 domain is below its target maturity");
    expect(text).toContain("Name ID (ID)");
    expect(text).not.toContain("Name GV");
    expect(text).toContain("There is 1 open high or critical scan finding");
    expect(text).toContain("Open database port (Portal)");
  });

  it("names only the three largest gaps, breaking ties by domain code", () => {
    const text = buildExecutiveSummary({
      ...empty,
      domains: [domain("GV", 0.5), domain("ID", 2), domain("PR", 1), domain("DE", 1), domain("RS", 0.2)],
    });
    expect(text).toContain("5 domains are below their target maturity");
    expect(text).toContain("Name ID");
    expect(text).toContain("Name DE");
    expect(text).toContain("Name PR");
    expect(text).not.toContain("Name GV");
    expect(text).not.toContain("Name RS");
    expect(text.indexOf("Name DE")).toBeLessThan(text.indexOf("Name PR"));
  });

  it("states overrides and conflicts, and handles an undetermined overall result", () => {
    const text = buildExecutiveSummary({
      ...empty,
      riskTier: null,
      overallMaturity: null,
      overallResidualRisk: null,
      overrideCount: 2,
      conflictCount: 1,
    });
    expect(text).toContain("could not be determined");
    expect(text).toContain("2 controls were overridden by the auditor");
    expect(text).toContain("1 control has an evidence conflict");
  });
});

describe("GET /assessments/:id/report", () => {
  it("is 409 before finalization, 403 for other organizations and 404 across organizations", async () => {
    const created = await createAssessment({ asset_ids: [ASSET_1_ID] });
    const id = created.body.assessment.id as string;
    const early = await getReport(id);
    expect(early.status).toBe(409);
    expect(early.body.code).toBe("ASSESSMENT_NOT_FINALIZED");

    expect((await getReport(id, "outsider-tok")).status).toBe(403);

    const foreign = crypto.randomUUID();
    ensureTable("assessments").push({
      id: foreign,
      organization_id: OTHER_ORG_ID,
      framework_id: FRAMEWORK_ID,
      status: "finalized",
      period_start: "2026-01-01",
      period_end: "2026-03-31",
      title: "Foreign",
    });
    const cross = await getReport(foreign);
    expect(cross.status).toBe(404);
    expect(cross.body.code).toBe("ASSESSMENT_NOT_FOUND");
  });

  it("returns all six domains with current vs target gaps and a summary built from real findings", async () => {
    const id = await runAudit();
    const res = await getReport(id);
    expect(res.status).toBe(200);

    const domains = res.body.domains as Array<Record<string, unknown>>;
    expect(domains.map((d) => d.domain_code)).toEqual(["GV", "ID", "PR", "DE", "RS", "RC"]);
    const byCode = Object.fromEntries(domains.map((d) => [d.domain_code, d]));
    expect(byCode.GV).toMatchObject({ avg_effective_maturity: 4, avg_target_maturity: 3, maturity_gap: 0 });
    expect(byCode.ID).toMatchObject({ avg_effective_maturity: 1, avg_target_maturity: 3, maturity_gap: 2 });
    expect(byCode.PR).toMatchObject({ avg_effective_maturity: 2, maturity_gap: 1 });
    expect(byCode.DE).toMatchObject({ avg_effective_maturity: 2, maturity_gap: 1, open_conflicts_count: 1 });
    expect(byCode.RS).toMatchObject({ avg_effective_maturity: 2.5, maturity_gap: 0.5 });
    expect(byCode.RC).toMatchObject({ avg_effective_maturity: null, avg_target_maturity: null, maturity_gap: null });

    expect(res.body.assessment.status).toBe("finalized");
    expect(res.body.frozen).toEqual({ findings: true, executiveSummary: true });
    const summary = res.body.executiveSummary as string;
    expect(summary).toBe(res.body.assessment.executive_summary);
    expect(summary).toContain("Identify");
    expect(summary).toContain("Detect");
    expect(summary).toContain("Protect");
    expect(summary).not.toContain("Respond (RS)");
    expect(summary).toContain("Weak TLS configuration");
    expect(summary).toContain("Missing HSTS header");
    expect(summary).not.toContain("Missing security.txt");
    expect(summary).toContain(res.body.assessment.overall_risk_tier);

    const items = res.body.conflictsAndOverrides as Array<Record<string, unknown>>;
    const gv = items.find((i) => i.control_code === "CTL-GV")!;
    const de = items.find((i) => i.control_code === "CTL-DE")!;
    expect(gv).toMatchObject({ has_override: true, has_conflict: false, auditor_override_maturity: 4 });
    expect(de).toMatchObject({ has_conflict: true, has_override: false });
    expect(items).toHaveLength(2);

    expect(res.body.assetSnapshots).toHaveLength(1);
    expect(res.body.assetSnapshots[0]).toMatchObject({
      name: "Customer Portal",
      latest_scan_score: 65,
      open_findings_count: 3,
    });
    expect((res.body.openFindings as Array<Record<string, unknown>>).map((f) => f.id).sort()).toEqual(
      [F_HSTS, F_TLS, F_TXT].sort()
    );
    expect(res.body.poamItemsLive).toBe(true);
    expect(Array.isArray(res.body.poamItems)).toBe(true);
    expect(res.body.poamGenerationMissing).toBe(false);
  });

  it("does not change when assets, scans or findings change after finalization", async () => {
    const id = await runAudit();
    const before = await getReport(id);

    ensureTable("organization_assets").find((a) => a.id === ASSET_1_ID)!.name = "Renamed Portal";
    for (const f of ensureTable("asset_scan_findings")) f.status = "resolved";
    ensureTable("asset_scans").push({
      id: crypto.randomUUID(),
      organization_id: ORG_ID,
      asset_id: ASSET_1_ID,
      scan_profile: "passive_only",
      observations_json: {},
      score: 99,
      scanned_at: "2026-06-01T00:00:00.000Z",
    });
    addFinding(
      "a9999999-9999-4999-8999-999999999999",
      "CTL-PR",
      "exposed_db",
      "critical",
      "Exposed database",
      SCAN_1_ID
    );

    const after = await getReport(id);
    const strip = (body: Record<string, unknown>) => ({ ...body, poamItems: undefined });
    expect(strip(after.body)).toEqual(strip(before.body));
    expect(after.body.assetSnapshots[0].name).toBe("Customer Portal");
  });

  it("does not leak stale frozen findings from an earlier failed finalize", async () => {
    const created = await createAssessment({ asset_ids: [ASSET_1_ID] });
    const id = created.body.assessment.id as string;
    for (const d of DOMAINS) {
      await put(id, d.controlId, { claimed_maturity: 2 });
    }
    await request(app).post(`${base}/assessments/${id}/submit`).set(auth("lead-tok"));
    await request(app)
      .post(`${base}/assessments/${id}/review`)
      .set(auth("auditor-tok"))
      .send({
        control_reviews: DOMAINS.map((d) => ({
          control_id: d.controlId,
          auditor_review_status: "approved",
        })),
      });
    const snapshot = ensureTable("assessment_asset_snapshots").find((s) => s.assessment_id === id)!;
    snapshot.snapshot_json = {
      ...(snapshot.snapshot_json as Row),
      open_findings: [{ id: "stale", severity: "critical", title: "Stale finding", asset_id: ASSET_1_ID }],
    };
    const fin = await request(app)
      .post(`${base}/assessments/${id}/finalize`)
      .set(auth("auditor-tok"))
      .send({ auditor_summary: SUMMARY });
    expect(fin.status).toBe(200);

    const res = await getReport(id);
    const ids = (res.body.openFindings as Array<Record<string, unknown>>).map((f) => f.id);
    expect(ids).not.toContain("stale");
    expect(ids).toContain(F_TLS);
    expect(res.body.executiveSummary).not.toContain("Stale finding");
  });

  it("falls back for audits finalized before freezing existed and marks it", async () => {
    const id = await runAudit();
    ensureTable("assessments").find((a) => a.id === id)!.executive_summary = null;
    for (const s of ensureTable("assessment_asset_snapshots")) {
      const json = { ...(s.snapshot_json as Row) };
      delete json.open_findings;
      delete json.latest_scan_score;
      delete json.latest_scan_at;
      s.snapshot_json = json;
    }
    const res = await getReport(id);
    expect(res.status).toBe(200);
    expect(res.body.frozen).toEqual({ findings: false, executiveSummary: false });
    expect(typeof res.body.executiveSummary).toBe("string");
    expect((res.body.executiveSummary as string).length).toBeGreaterThan(20);
    expect(res.body.domains).toHaveLength(6);
    expect(res.body.assetSnapshots[0].latest_scan_score).toBe(65);
    expect((res.body.openFindings as unknown[]).length).toBe(3);
  });

  it("reports missing POA&M generation", async () => {
    const id = await runAudit();
    store.tables.audit_logs = ensureTable("audit_logs").filter((r) => r.action !== "POAM_GENERATED");
    const res = await getReport(id);
    expect(res.body.poamGenerationMissing).toBe(true);
  });

  it("generates POA&M from the findings frozen at finalization", async () => {
    const id = await runAudit();
    store.tables.poam_items = [];
    store.tables.audit_logs = ensureTable("audit_logs").filter((r) => r.action !== "POAM_GENERATED");
    for (const f of ensureTable("asset_scan_findings")) f.status = "resolved";

    const gen = await request(app)
      .post(`${base}/poam/generate`)
      .set(auth("lead-tok"))
      .send({ assessment_id: id });
    expect(gen.status).toBe(200);
    const findingItems = ensureTable("poam_items").filter((i) => i.scan_finding_id);
    expect(findingItems.map((i) => i.scan_finding_id).sort()).toEqual([F_HSTS, F_TLS].sort());
    expect(String(findingItems[0].title)).toContain("Customer Portal");
  });
});

describe("GET /dashboard", () => {
  it("returns org-scoped counts and never includes another organization", async () => {
    const assessment = (status: string, orgId = ORG_ID) =>
      ensureTable("assessments").push({
        id: crypto.randomUUID(),
        organization_id: orgId,
        framework_id: FRAMEWORK_ID,
        status,
        title: status,
      });
    assessment("draft");
    assessment("submitted");
    assessment("revision_required");
    assessment("finalized");
    assessment("finalized");
    assessment("submitted", OTHER_ORG_ID);
    assessment("finalized", OTHER_ORG_ID);

    ensureTable("organization_assets").push({
      id: ASSET_3_ID,
      organization_id: ORG_ID,
      name: "Retired Box",
      asset_type: "server",
      status: "retired",
    });
    const scan = (assetId: string, orgId: string, score: number, at: string) =>
      ensureTable("asset_scans").push({
        id: crypto.randomUUID(),
        organization_id: orgId,
        asset_id: assetId,
        scan_profile: "passive_only",
        score,
        scanned_at: at,
      });
    scan(ASSET_1_ID, ORG_ID, 40, "2026-03-01T00:00:00.000Z");
    scan(ASSET_1_ID, ORG_ID, 80, "2026-04-01T00:00:00.000Z");
    scan(ASSET_3_ID, ORG_ID, 5, "2026-05-01T00:00:00.000Z");
    scan(OTHER_ASSET_ID, OTHER_ORG_ID, 1, "2026-06-01T00:00:00.000Z");
    // Seeded scans: asset 1 has 65 (older than 80 above) and asset 2 has 55; latest are 80 and 55.

    const poam = (priority: string, status: string, dueDate: string | null, orgId = ORG_ID) =>
      ensureTable("poam_items").push({
        id: crypto.randomUUID(),
        organization_id: orgId,
        assessment_id: crypto.randomUUID(),
        title: "item",
        description: "d",
        priority,
        status,
        due_date: dueDate,
      });
    poam("critical", "open", "2020-01-01");
    poam("high", "in_progress", "2999-01-01");
    poam("high", "remediated", "2020-01-01");
    poam("medium", "pending_reverify", null);
    poam("critical", "accepted_risk", "2020-01-01");
    poam("critical", "open", "2020-01-01", OTHER_ORG_ID);

    const res = await request(app).get(`${base}/dashboard`).set(auth("lead-tok"));
    expect(res.status).toBe(200);
    expect(res.body.assets).toEqual({ active: 2 });
    expect(res.body.scans.assetsWithScan).toBe(2);
    expect(res.body.scans.latestAverageScore).toBe(67.5);
    const recent = res.body.scans.recent as Array<Record<string, unknown>>;
    expect(recent.length).toBeLessThanOrEqual(5);
    expect(recent.every((s) => s.asset_id !== OTHER_ASSET_ID)).toBe(true);
    expect(recent[0]).toMatchObject({ asset_id: ASSET_3_ID, asset_name: "Retired Box", score: 5 });
    expect(res.body.assessments).toEqual({ active: 3, finalized: 2 });
    expect(res.body.pendingAuditorReviews).toBe(1);
    expect(res.body.poam).toEqual({
      openByPriority: { critical: 1, high: 1, medium: 1, low: 0 },
      overdue: 1,
    });

    expect((await request(app).get(`${base}/dashboard`).set(auth("outsider-tok"))).status).toBe(403);
    const other = await request(app)
      .get(`/api/v1/orgs/${OTHER_ORG_ID}/dashboard`)
      .set(auth("outsider-tok"));
    expect(other.status).toBe(200);
    expect(other.body.assessments).toEqual({ active: 1, finalized: 1 });
    expect(other.body.pendingAuditorReviews).toBe(1);
    expect(other.body.poam.openByPriority.critical).toBe(1);
    expect(other.body.assets).toEqual({ active: 1 });
  });
});

describe("POST /assessments with carry_from_assessment_id", () => {
  const SOURCE_ID = "5a5a0000-0000-4000-8000-000000000001";
  const EV_FRESH = "e0000000-0000-4000-8000-000000000001";
  const EV_EXPIRED = "e0000000-0000-4000-8000-000000000002";
  const EV_REJECTED = "e0000000-0000-4000-8000-000000000003";
  const EV_NEW = "e0000000-0000-4000-8000-000000000004";
  const NEW_PERIOD = { period_start: "2026-07-01", period_end: "2026-09-30" };

  function caRow(code: string, fields: Row) {
    return {
      id: crypto.randomUUID(),
      assessment_id: SOURCE_ID,
      organization_id: ORG_ID,
      control_id: ctl(code),
      assigned_to: null,
      is_applicable: true,
      na_justification: null,
      target_maturity: 3,
      claimed_maturity: null,
      effective_maturity: null,
      flags_json: [],
      evidence_snapshot_json: null,
      contributor_note: null,
      auditor_override_maturity: null,
      auditor_override_reason: null,
      auditor_review_status: "pending",
      auditor_comment: null,
      last_edited_by: null,
      carried_over_unconfirmed: false,
      ...fields,
    };
  }

  function seedSource() {
    ensureTable("assessments").push({
      id: SOURCE_ID,
      organization_id: ORG_ID,
      framework_id: FRAMEWORK_ID,
      title: "Source",
      period_start: "2026-01-01",
      period_end: "2026-03-31",
      scoping_answers_json: { has_public_web: true, has_cloud: false },
      target_maturity_default: 3,
      status: "finalized",
      created_by: LEAD_ID,
      finalized_at: "2026-04-02T00:00:00.000Z",
      executive_summary: "old",
    });
    for (const assetId of [ASSET_1_ID, ASSET_2_ID]) {
      ensureTable("assessment_asset_snapshots").push({
        id: crypto.randomUUID(),
        assessment_id: SOURCE_ID,
        organization_id: ORG_ID,
        source_asset_id: assetId,
        snapshot_json: { id: assetId },
        latest_scan_id: null,
      });
    }
    const gv = caRow("GV", {
      claimed_maturity: 3,
      target_maturity: 4,
      contributor_note: "GV note",
      assigned_to: AUDITOR_ID,
      auditor_override_maturity: 4,
      auditor_override_reason: "Verified through management attestations",
      auditor_review_status: "approved",
      auditor_comment: "Looks fine",
      evidence_snapshot_json: [{ id: EV_FRESH }],
    });
    ensureTable("control_assessments").push(
      gv,
      caRow("ID", {}),
      caRow("PR", { is_applicable: false, na_justification: "Not hosted by us" }),
      caRow("DE", { is_applicable: false, na_justification: "Excluded by scoping" }),
      caRow("RS", { claimed_maturity: 4 })
    );
    const evidence = (id: string, expiresAt: string, status: string) => ({
      id,
      organization_id: ORG_ID,
      title: id,
      doc_type: "report",
      storage_path: `org/${id}`,
      original_filename: "f.pdf",
      mime_type: "application/pdf",
      size_bytes: 1,
      sha256_hash: "x",
      evidence_date: "2026-01-10",
      expires_at: expiresAt,
      auditor_status: status,
      auditor_note: null,
      verified_by: null,
      verified_at: null,
    });
    ensureTable("evidence_artifacts").push(
      evidence(EV_FRESH, "2027-12-31", "verified"),
      evidence(EV_EXPIRED, "2026-03-31", "verified"),
      evidence(EV_REJECTED, "2027-12-31", "rejected"),
      evidence(EV_NEW, "2027-12-31", "pending")
    );
    const sourceCa = (code: string) =>
      ensureTable("control_assessments").find(
        (r) => r.assessment_id === SOURCE_ID && r.control_id === ctl(code)
      )!;
    for (const [caId, evidenceId] of [
      [gv.id, EV_FRESH],
      [gv.id, EV_EXPIRED],
      [gv.id, EV_REJECTED],
      [sourceCa("RS").id, EV_EXPIRED],
      [sourceCa("PR").id, EV_REJECTED],
    ] as Array<[unknown, string]>) {
      ensureTable("control_assessment_evidence").push({
        control_assessment_id: caId,
        evidence_id: evidenceId,
        linked_by: LEAD_ID,
        linked_at: "2026-01-11T00:00:00.000Z",
      });
    }
    ensureTable("organization_assets").find((a) => a.id === ASSET_2_ID)!.status = "retired";
    addFinding("a4444444-4444-4444-8444-444444444444", "CTL-RS", "weak_tls", "high", "RS finding");
  }

  const carry = (extra: Record<string, unknown> = {}) =>
    createAssessment({ ...NEW_PERIOD, carry_from_assessment_id: SOURCE_ID, ...extra });

  const newCas = (assessmentId: string) =>
    ensureTable("control_assessments").filter((r) => r.assessment_id === assessmentId);
  const caFor = (assessmentId: string, code: string) =>
    newCas(assessmentId).find((r) => r.control_id === ctl(code))!;

  it("clones answers, active assets and fresh evidence, and re-evaluates against latest scans", async () => {
    seedSource();
    const res = await carry();
    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    const entry = (id: string, expiresAt: string, codes: string[]) => ({
      evidence_id: id,
      title: id,
      expires_at: expiresAt,
      controls: codes.map((code) => ({
        id: ctl(code),
        code: `CTL-${code}`,
        title: `${DOMAINS.find((d) => d.code === code)!.name} control`,
      })),
    });
    expect(res.body.carryForwardSummary).toEqual({
      clonedControls: 5,
      skippedRetiredAssets: 1,
      expiredEvidenceSkipped: [entry(EV_EXPIRED, "2026-03-31", ["GV", "RS"])],
      rejectedEvidenceSkipped: [entry(EV_REJECTED, "2027-12-31", ["GV", "PR"])],
      unconfirmedControls: 3,
    });
    const logged = ensureTable("audit_logs").find((l) => l.action === "ASSESSMENT_CREATED")!;
    expect((logged.after_json as Row).carry_forward).toMatchObject({
      expiredEvidenceSkipped: 1,
      rejectedEvidenceSkipped: 1,
    });
    const assessment = res.body.assessment;
    expect(assessment.carried_from_assessment_id).toBe(SOURCE_ID);
    expect(assessment.status).toBe("draft");
    expect(assessment.executive_summary ?? null).toBeNull();

    const row = ensureTable("assessments").find((a) => a.id === assessment.id)!;
    expect(row.scoping_answers_json).toEqual({ has_public_web: true, has_cloud: false });

    const snaps = ensureTable("assessment_asset_snapshots").filter((s) => s.assessment_id === assessment.id);
    expect(snaps.map((s) => s.source_asset_id)).toEqual([ASSET_1_ID]);

    const gv = caFor(assessment.id, "GV");
    expect(gv).toMatchObject({
      claimed_maturity: 3,
      target_maturity: 4,
      contributor_note: "GV note",
      assigned_to: null,
      auditor_override_maturity: null,
      auditor_override_reason: null,
      auditor_review_status: "pending",
      auditor_comment: null,
      evidence_snapshot_json: null,
      carried_over_unconfirmed: true,
    });
    const links = ensureTable("control_assessment_evidence").filter((l) => l.control_assessment_id === gv.id);
    expect(links.map((l) => l.evidence_id)).toEqual([EV_FRESH]);
    expect(gv.effective_maturity).toBe(3);

    expect(caFor(assessment.id, "ID")).toMatchObject({ claimed_maturity: null, carried_over_unconfirmed: false });
    expect(caFor(assessment.id, "PR")).toMatchObject({
      is_applicable: false,
      na_justification: "Not hosted by us",
      carried_over_unconfirmed: true,
    });
    expect(caFor(assessment.id, "DE")).toMatchObject({
      is_applicable: false,
      na_justification: "Excluded by scoping",
      carried_over_unconfirmed: false,
    });
    const rs = caFor(assessment.id, "RS");
    expect(rs.carried_over_unconfirmed).toBe(true);
    expect(rs.flags_json).toContain("EVIDENCE_CONFLICT");
    expect(rs.effective_maturity).toBe(2);
    expect(caFor(assessment.id, "RC")).toMatchObject({
      claimed_maturity: null,
      target_maturity: 3,
      is_applicable: true,
      carried_over_unconfirmed: false,
    });
    expect(newCas(assessment.id)).toHaveLength(6);
  });

  it("lists evidence to renew on GET /assessments/:id until fresh evidence is linked", async () => {
    seedSource();
    const created = await carry();
    const id = created.body.assessment.id as string;
    const detail = async (token = "lead-tok") =>
      (await request(app).get(`${base}/assessments/${id}`).set(auth(token))).body
        .needsFreshEvidence as Array<Record<string, unknown>>;
    const codes = (entry: Record<string, unknown>) =>
      (entry.controls as Array<{ code: string }>).map((c) => c.code);

    // GV already holds the carried fresh evidence and PR is manually N/A, so only RS still needs renewal.
    let list = await detail("auditor-tok");
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ evidence_id: EV_EXPIRED, reason: "expired", title: EV_EXPIRED });
    expect(codes(list[0])).toEqual(["CTL-RS"]);

    // Making PR applicable brings its rejected evidence back into the list, sorted by title.
    await put(id, ctl("PR"), { is_applicable: true, claimed_maturity: 2 });
    list = await detail();
    expect(list.map((e) => `${e.reason}:${codes(e).join(",")}`)).toEqual([
      "expired:CTL-RS",
      "rejected:CTL-PR",
    ]);

    // Fresh evidence that is not rejected clears a control.
    const link = await request(app)
      .post(`${base}/assessments/${id}/controls/${ctl("RS")}/evidence`)
      .set(auth("lead-tok"))
      .send({ evidence_id: EV_NEW });
    expect(link.status).toBe(200);
    list = await detail();
    expect(list.map((e) => e.reason)).toEqual(["rejected"]);
    await request(app)
      .post(`${base}/assessments/${id}/controls/${ctl("PR")}/evidence`)
      .set(auth("lead-tok"))
      .send({ evidence_id: EV_NEW });
    expect(await detail()).toEqual([]);
  });

  it("returns an empty needsFreshEvidence for plain and finalized assessments", async () => {
    seedSource();
    const plain = await createAssessment({
      asset_ids: [ASSET_1_ID],
      period_start: "2027-01-01",
      period_end: "2027-03-31",
    });
    const plainDetail = await request(app)
      .get(`${base}/assessments/${plain.body.assessment.id}`)
      .set(auth("lead-tok"));
    expect(plainDetail.body.needsFreshEvidence).toEqual([]);

    const carried = await carry();
    const carriedId = carried.body.assessment.id as string;
    ensureTable("assessments").find((a) => a.id === carriedId)!.status = "finalized";
    const finalized = await request(app).get(`${base}/assessments/${carriedId}`).set(auth("lead-tok"));
    expect(finalized.body.needsFreshEvidence).toEqual([]);
  });

  it("validates the source assessment", async () => {
    seedSource();
    const unknown = await carry({ carry_from_assessment_id: crypto.randomUUID() });
    expect(unknown.status).toBe(404);
    expect(unknown.body.code).toBe("ASSESSMENT_NOT_FOUND");

    const foreign = crypto.randomUUID();
    ensureTable("assessments").push({
      id: foreign,
      organization_id: OTHER_ORG_ID,
      framework_id: FRAMEWORK_ID,
      status: "finalized",
      period_start: "2025-01-01",
      period_end: "2025-03-31",
      title: "Foreign",
    });
    expect((await carry({ carry_from_assessment_id: foreign })).status).toBe(404);

    ensureTable("assessments").find((a) => a.id === SOURCE_ID)!.status = "submitted";
    const draft = await carry();
    expect(draft.status).toBe(409);
    expect(draft.body.code).toBe("ASSESSMENT_NOT_FINALIZED");

    const row = ensureTable("assessments").find((a) => a.id === SOURCE_ID)!;
    row.status = "finalized";
    row.framework_id = OTHER_FRAMEWORK_ID;
    const mismatch = await carry();
    expect(mismatch.status).toBe(422);
    expect(mismatch.body.code).toBe("FRAMEWORK_MISMATCH");
  });

  it("leaves no half-built draft when a step fails, and a retry succeeds", async () => {
    seedSource();
    store.failInsertTables.add("control_assessments");
    const failed = await carry();
    expect(failed.status).toBe(500);
    expect(ensureTable("assessments").map((a) => a.id)).toEqual([SOURCE_ID]);
    expect(ensureTable("assessment_asset_snapshots").every((s) => s.assessment_id === SOURCE_ID)).toBe(true);
    expect(ensureTable("assessment_editors")).toHaveLength(0);

    store.failInsertTables.clear();
    const retry = await carry();
    expect(retry.status).toBe(201);
  });

  it("keeps the plain create response unchanged", async () => {
    const res = await createAssessment({ asset_ids: [ASSET_1_ID] });
    expect(res.status).toBe(201);
    expect(res.body.assessment.id).toBeTypeOf("string");
    expect("carryForwardSummary" in res.body).toBe(false);
    expect(res.body.assessment.carried_from_assessment_id).toBeNull();
  });

  it("clears the unconfirmed flag only on a changed answer or explicit confirmation, and blocks submit until then", async () => {
    seedSource();
    const created = await carry();
    const id = created.body.assessment.id as string;

    const same = await put(id, ctl("GV"), { claimed_maturity: 3, contributor_note: "edited note" });
    expect(same.status).toBe(200);
    expect(same.body.controlAssessment.carried_over_unconfirmed).toBe(true);
    expect(same.body.controlAssessment.contributor_note).toBe("edited note");

    const noteOnly = await put(id, ctl("PR"), { is_applicable: false, na_justification: "Still not ours" });
    expect(noteOnly.body.controlAssessment.carried_over_unconfirmed).toBe(true);

    const blocked = await request(app).post(`${base}/assessments/${id}/submit`).set(auth("lead-tok"));
    expect(blocked.status).toBe(422);
    expect(blocked.body.code).toBe("INCOMPLETE_ASSESSMENT");
    expect([...blocked.body.details.unconfirmed_carried_over].sort()).toEqual(
      [ctl("GV"), ctl("PR"), ctl("RS")].sort()
    );

    const changed = await put(id, ctl("RS"), { claimed_maturity: 2 });
    expect(changed.body.controlAssessment.carried_over_unconfirmed).toBe(false);

    const confirmed = await put(id, ctl("GV"), { confirm_carried_over: true });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.controlAssessment.carried_over_unconfirmed).toBe(false);
    expect(confirmed.body.controlAssessment.claimed_maturity).toBe(3);

    const toggled = await put(id, ctl("PR"), { is_applicable: true, claimed_maturity: 2 });
    expect(toggled.body.controlAssessment.carried_over_unconfirmed).toBe(false);

    const unflagged = await put(id, ctl("ID"), { claimed_maturity: 2 });
    expect(unflagged.body.controlAssessment.carried_over_unconfirmed).toBe(false);
    await put(id, ctl("RC"), { claimed_maturity: 2 });

    const ok = await request(app).post(`${base}/assessments/${id}/submit`).set(auth("lead-tok"));
    expect(ok.status).toBe(200);
  });
});

describe("report trackedInEarlierAudits", () => {
  const P2 = { period_start: "2026-04-01", period_end: "2026-06-30" };

  async function secondAudit(): Promise<string> {
    const created = await createAssessment({ ...P2, asset_ids: [ASSET_1_ID] });
    expect(created.status).toBe(201);
    const id = created.body.assessment.id as string;
    for (const d of DOMAINS) expect((await put(id, d.controlId, { claimed_maturity: 2 })).status).toBe(200);
    expect((await request(app).post(`${base}/assessments/${id}/submit`).set(auth("lead-tok"))).status).toBe(200);
    expect(
      (
        await request(app)
          .post(`${base}/assessments/${id}/review`)
          .set(auth("auditor-tok"))
          .send({
            control_reviews: DOMAINS.map((d) => ({
              control_id: d.controlId,
              auditor_review_status: "approved",
            })),
          })
      ).status
    ).toBe(200);
    const fin = await request(app)
      .post(`${base}/assessments/${id}/finalize`)
      .set(auth("auditor-tok"))
      .send({ auditor_summary: SUMMARY });
    expect(fin.status).toBe(200);
    return id;
  }

  it("shows earlier items of any status covering this audit's gaps, not foreign ones", async () => {
    const first = await runAudit();
    const earlier = ensureTable("poam_items").filter((i) => i.assessment_id === first);
    expect(earlier).toHaveLength(6);

    const foreignCa = crypto.randomUUID();
    ensureTable("control_assessments").push({
      id: foreignCa,
      assessment_id: crypto.randomUUID(),
      organization_id: OTHER_ORG_ID,
      control_id: ctl("GV"),
    });
    ensureTable("poam_items").push({
      id: "f0f0f0f0-0000-4000-8000-000000000001",
      organization_id: OTHER_ORG_ID,
      assessment_id: crypto.randomUUID(),
      control_assessment_id: foreignCa,
      scan_finding_id: null,
      asset_id: null,
      title: "foreign",
      description: "d",
      priority: "high",
      status: "open",
    });

    const second = await secondAudit();
    const report = await getReport(second);
    expect(report.status).toBe(200);
    const own = (report.body.poamItems as Array<Record<string, unknown>>).map((i) => i.id);
    const tracked = (report.body.trackedInEarlierAudits as Array<Record<string, unknown>>).map((i) => i.id);

    expect(tracked.sort()).toEqual(earlier.map((i) => i.id).sort());
    expect(own.some((id) => tracked.includes(id))).toBe(false);
    expect(own).toHaveLength(2);
    expect(tracked).not.toContain("f0f0f0f0-0000-4000-8000-000000000001");
    expect((report.body.trackedInEarlierAudits as Array<Record<string, unknown>>)[0]).toHaveProperty(
      "scan_backed"
    );

    const remediated = earlier.find((i) => i.control_assessment_id)!;
    remediated.status = "remediated";
    const again = await getReport(second);
    const trackedAgain = (again.body.trackedInEarlierAudits as Array<Record<string, unknown>>).map((i) => i.id);
    expect(trackedAgain).toHaveLength(6);
    expect(trackedAgain).toContain(remediated.id);

    const firstReport = await getReport(first);
    expect(firstReport.body.trackedInEarlierAudits).toEqual([]);
  });
});

describe("legacy routes", () => {
  it("returns 404 for the removed unauthenticated endpoints and ships no chatbot code", async () => {
    for (const route of [
      "/api/url/audit",
      "/api/chatbot/chat",
      "/api/chatbot/upload",
      "/api/assessment/create-organization",
    ]) {
      const res = await request(app).post(route).send({});
      expect(res.status, route).toBe(404);
      expect(res.body.code).toBe("NOT_FOUND");
    }
    const backendRoot = path.resolve(__dirname, "../..");
    expect(fs.existsSync(path.join(backendRoot, "chatbot"))).toBe(false);
    expect(fs.existsSync(path.join(backendRoot, "src/auth/chatbot.routes.ts"))).toBe(false);
  });
});
