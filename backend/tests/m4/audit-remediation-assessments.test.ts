import crypto from "crypto";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;

interface Filter {
  type: "eq" | "in" | "is" | "not_is" | "neq";
  col: string;
  val: unknown;
}

const store = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  usersByToken: new Map<string, { id: string; email: string }>(),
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

  const pick = (data: Row[]) =>
    cardinality === "single"
      ? data.length === 1
        ? { data: data[0], error: null }
        : { data: null, error: { message: `Expected single row in ${table}, got ${data.length}` } }
      : cardinality === "maybeSingle"
        ? { data: data[0] ?? null, error: null }
        : { data, error: null };

  const one = (rows: Row[]) => pick(rows.map((row) => structuredClone(row)));

  const execute = async () => {
    const rows = ensureTable(table);

    if (operation === "insert") {
      const items = Array.isArray(payload) ? payload : [payload!];
      const inserted = items.map((item) => {
        const row: Row = {
          id: item.id ?? crypto.randomUUID(),
          created_at: item.created_at ?? new Date().toISOString(),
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
      return one(deleted);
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
    else if (limitCount !== null) result = result.slice(0, limitCount);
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
    not: (col: string, operator: string, val: unknown) => {
      if (operator === "is") filters.push({ type: "not_is", col, val });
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
import { getAssessmentReport } from "../../src/modules/reports/report.service";

const app = createApp();

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const ADMIN_ID = "21111111-1111-4111-8111-111111111111";
const LEAD_ID = "22222222-2222-4222-8222-222222222222";
const CONTRIB_ID = "33333333-3333-4333-8333-333333333333";
const AUDITOR_ID = "44444444-4444-4444-8444-444444444444";

const FW_ID = "55555555-5555-4555-8555-555555555551";
const DOMAIN_ID = "55555555-5555-4555-8555-555555555552";
const REQ_1_ID = "55555555-5555-4555-8555-555555555553";
const REQ_2_ID = "55555555-5555-4555-8555-555555555554";
const REQ_3_ID = "55555555-5555-4555-8555-555555555555";
const CTRL_1_ID = "66666666-6666-4666-8666-666666666661";
const CTRL_2_ID = "66666666-6666-4666-8666-666666666662";
const CTRL_3_ID = "66666666-6666-4666-8666-666666666663";

const ASSET_IN_SCOPE_ID = "77777777-7777-4777-8777-777777777771";
const ASSET_EXCLUDED_PROD_ID = "77777777-7777-4777-8777-777777777772";
const ASSET_STAGING_ID = "77777777-7777-4777-8777-777777777773";
const ASSET_RETIRED_PROD_ID = "77777777-7777-4777-8777-777777777774";

const SCAN_IN_SCOPE_ID = "88888888-8888-4888-8888-888888888881";
const SCAN_EXCLUDED_ID = "88888888-8888-4888-8888-888888888882";

const EVIDENCE_ID = "99999999-9999-4999-8999-999999999991";

const TOKENS = {
  admin: "tok-admin",
  lead: "tok-lead",
  contrib: "tok-contrib",
  auditor: "tok-auditor",
};

function seedBase() {
  store.tables = {
    organizations: [{ id: ORG_ID, name: "Acme Corp" }],
    organization_members: [
      { id: crypto.randomUUID(), organization_id: ORG_ID, user_id: ADMIN_ID, role: "org_admin", audience_tag: null },
      { id: crypto.randomUUID(), organization_id: ORG_ID, user_id: LEAD_ID, role: "security_lead", audience_tag: null },
      { id: crypto.randomUUID(), organization_id: ORG_ID, user_id: CONTRIB_ID, role: "contributor", audience_tag: null },
      { id: crypto.randomUUID(), organization_id: ORG_ID, user_id: AUDITOR_ID, role: "auditor", audience_tag: null },
    ],
    frameworks: [{ id: FW_ID, code: "nist_csf_2", name: "NIST CSF 2.0", version: "2.0", is_active: true }],
    framework_domains: [{ id: DOMAIN_ID, framework_id: FW_ID, code: "PR", name: "Protect", sort_order: 1 }],
    framework_requirements: [
      { id: REQ_1_ID, domain_id: DOMAIN_ID, code: "PR.AA-01", title: "Identity", description: null },
      { id: REQ_2_ID, domain_id: DOMAIN_ID, code: "PR.DS-01", title: "Data", description: null },
      { id: REQ_3_ID, domain_id: DOMAIN_ID, code: "PR.PS-01", title: "Platform", description: null },
    ],
    controls: [
      {
        id: CTRL_1_ID,
        code: "CTRL-01",
        title: "MFA",
        plain_question: "Is MFA enforced?",
        audience_tag: "it",
        applicable_asset_types: ["webapp"],
        scoping_tags: [],
        rubric_json: {},
        weight: 1,
        default_target_maturity: 3,
      },
      {
        id: CTRL_2_ID,
        code: "CTRL-02",
        title: "TLS",
        plain_question: "Is TLS enforced?",
        audience_tag: "it",
        applicable_asset_types: ["webapp"],
        scoping_tags: [],
        rubric_json: {},
        weight: 1,
        default_target_maturity: 3,
      },
      {
        id: CTRL_3_ID,
        code: "CTRL-03",
        title: "Physical",
        plain_question: "Physical access controls?",
        audience_tag: "it",
        applicable_asset_types: ["office"],
        scoping_tags: [],
        rubric_json: {},
        weight: 1,
        default_target_maturity: 3,
      },
    ],
    control_framework_mappings: [
      { id: crypto.randomUUID(), control_id: CTRL_1_ID, requirement_id: REQ_1_ID },
      { id: crypto.randomUUID(), control_id: CTRL_2_ID, requirement_id: REQ_2_ID },
      { id: crypto.randomUUID(), control_id: CTRL_3_ID, requirement_id: REQ_3_ID },
    ],
    organization_assets: [
      {
        id: ASSET_IN_SCOPE_ID,
        organization_id: ORG_ID,
        name: "In-scope App",
        asset_type: "webapp",
        url: "https://app.example.com",
        hostname: "app.example.com",
        owner: "Platform",
        location: "us-east",
        environment: "prod",
        confidentiality: "high",
        integrity: "high",
        availability: "medium",
        cia_impact_score: 4,
        status: "active",
      },
      {
        id: ASSET_EXCLUDED_PROD_ID,
        organization_id: ORG_ID,
        name: "Excluded Prod API",
        asset_type: "api",
        url: "https://api.example.com",
        hostname: "api.example.com",
        owner: "Payments",
        location: "us-east",
        environment: "prod",
        confidentiality: "high",
        integrity: "high",
        availability: "high",
        cia_impact_score: 5,
        status: "active",
      },
      {
        id: ASSET_STAGING_ID,
        organization_id: ORG_ID,
        name: "Staging App",
        asset_type: "webapp",
        url: "https://staging.example.com",
        hostname: "staging.example.com",
        owner: "Platform",
        location: "us-east",
        environment: "staging",
        confidentiality: "low",
        integrity: "low",
        availability: "low",
        cia_impact_score: 1,
        status: "active",
      },
      {
        id: ASSET_RETIRED_PROD_ID,
        organization_id: ORG_ID,
        name: "Retired Prod App",
        asset_type: "webapp",
        url: "https://old.example.com",
        hostname: "old.example.com",
        owner: "Legacy",
        location: "us-east",
        environment: "prod",
        confidentiality: "medium",
        integrity: "medium",
        availability: "medium",
        cia_impact_score: 3,
        status: "retired",
      },
    ],
    asset_scans: [
      {
        id: SCAN_IN_SCOPE_ID,
        organization_id: ORG_ID,
        asset_id: ASSET_IN_SCOPE_ID,
        score: 80,
        scanned_at: "2026-06-01T00:00:00.000Z",
        scan_profile: "web_passive",
        observations_json: {},
        target_url: "https://app.example.com",
      },
      {
        id: SCAN_EXCLUDED_ID,
        organization_id: ORG_ID,
        asset_id: ASSET_EXCLUDED_PROD_ID,
        score: 55,
        scanned_at: "2026-06-01T00:00:00.000Z",
        scan_profile: "web_passive",
        observations_json: {},
        target_url: "https://api.example.com",
      },
    ],
    asset_scan_findings: [
      {
        id: crypto.randomUUID(),
        organization_id: ORG_ID,
        scan_id: SCAN_IN_SCOPE_ID,
        asset_id: ASSET_IN_SCOPE_ID,
        control_code: "CTRL-02",
        finding_type: "missing_hsts",
        severity: "medium",
        title: "Missing HSTS",
        description: "desc",
        remediation_hint: "hint",
        evidence_detail_json: {},
        status: "open",
      },
      {
        id: crypto.randomUUID(),
        organization_id: ORG_ID,
        scan_id: SCAN_EXCLUDED_ID,
        asset_id: ASSET_EXCLUDED_PROD_ID,
        control_code: "CTRL-02",
        finding_type: "expired_cert",
        severity: "critical",
        title: "Expired cert",
        description: "desc",
        remediation_hint: "hint",
        evidence_detail_json: {},
        status: "open",
      },
      {
        id: crypto.randomUUID(),
        organization_id: ORG_ID,
        scan_id: SCAN_EXCLUDED_ID,
        asset_id: ASSET_EXCLUDED_PROD_ID,
        control_code: "CTRL-02",
        finding_type: "weak_tls",
        severity: "high",
        title: "Weak TLS",
        description: "desc",
        remediation_hint: "hint",
        evidence_detail_json: {},
        status: "open",
      },
      {
        id: crypto.randomUUID(),
        organization_id: ORG_ID,
        scan_id: SCAN_EXCLUDED_ID,
        asset_id: ASSET_EXCLUDED_PROD_ID,
        control_code: "CTRL-02",
        finding_type: "info_header",
        severity: "low",
        title: "Server header",
        description: "desc",
        remediation_hint: "hint",
        evidence_detail_json: {},
        status: "open",
      },
      {
        id: crypto.randomUUID(),
        organization_id: ORG_ID,
        scan_id: SCAN_EXCLUDED_ID,
        asset_id: ASSET_EXCLUDED_PROD_ID,
        control_code: "CTRL-02",
        finding_type: "old_resolved",
        severity: "critical",
        title: "Resolved issue",
        description: "desc",
        remediation_hint: "hint",
        evidence_detail_json: {},
        status: "resolved",
      },
    ],
    evidence_artifacts: [
      {
        id: EVIDENCE_ID,
        organization_id: ORG_ID,
        title: "MFA Policy",
        doc_type: "policy",
        storage_path: "org/mfa.pdf",
        original_filename: "mfa.pdf",
        mime_type: "application/pdf",
        size_bytes: 1024,
        sha256_hash: "abc",
        evidence_date: "2026-01-15",
        expires_at: "2027-01-15",
        auditor_status: "verified",
        auditor_note: null,
        verified_by: AUDITOR_ID,
        verified_at: "2026-02-01T00:00:00.000Z",
        uploaded_by: LEAD_ID,
      },
    ],
    assessments: [],
    assessment_editors: [],
    assessment_asset_snapshots: [],
    assessment_domain_results: [],
    control_assessments: [],
    control_assessment_evidence: [],
    poam_items: [],
    audit_logs: [],
  };

  store.usersByToken.clear();
  store.usersByToken.set(TOKENS.admin, { id: ADMIN_ID, email: "admin@example.com" });
  store.usersByToken.set(TOKENS.lead, { id: LEAD_ID, email: "lead@example.com" });
  store.usersByToken.set(TOKENS.contrib, { id: CONTRIB_ID, email: "contrib@example.com" });
  store.usersByToken.set(TOKENS.auditor, { id: AUDITOR_ID, email: "auditor@example.com" });
}

async function createDraftAssessment(assetIds: string[] = [ASSET_IN_SCOPE_ID]) {
  const res = await request(app)
    .post(`/api/v1/orgs/${ORG_ID}/assessments`)
    .set("Authorization", `Bearer ${TOKENS.lead}`)
    .send({
      title: "Q2 Audit",
      framework_code: "nist_csf_2",
      period_start: "2026-04-01",
      period_end: "2026-06-30",
      target_maturity_default: 3,
      asset_ids: assetIds,
    });
  expect(res.status).toBe(201);
  return res.body.assessment.id as string;
}

async function answerAllControlsAndSubmit(assessmentId: string) {
  await request(app)
    .put(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/controls/${CTRL_1_ID}`)
    .set("Authorization", `Bearer ${TOKENS.lead}`)
    .send({ claimed_maturity: 3 })
    .expect(200);

  await request(app)
    .post(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/controls/${CTRL_1_ID}/evidence`)
    .set("Authorization", `Bearer ${TOKENS.lead}`)
    .send({ evidence_id: EVIDENCE_ID })
    .expect(200);

  await request(app)
    .put(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/controls/${CTRL_2_ID}`)
    .set("Authorization", `Bearer ${TOKENS.lead}`)
    .send({ claimed_maturity: 2 })
    .expect(200);

  await request(app)
    .put(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/controls/${CTRL_3_ID}`)
    .set("Authorization", `Bearer ${TOKENS.lead}`)
    .send({ is_applicable: false, na_justification: "Remote-only company" })
    .expect(200);

  await request(app)
    .post(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/submit`)
    .set("Authorization", `Bearer ${TOKENS.lead}`)
    .expect(200);
}

describe("Task 4: Audit remediation assessments", () => {
  beforeEach(() => {
    seedBase();
  });

  it("blocks finalization while any control is pending, succeeds once all are approved, and exposes reviewSummary on report", async () => {
    const assessmentId = await createDraftAssessment();
    await answerAllControlsAndSubmit(assessmentId);

    // Approve only 2 of 3 controls -> 1 remains pending
    await request(app)
      .post(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/review`)
      .set("Authorization", `Bearer ${TOKENS.auditor}`)
      .send({
        control_reviews: [
          { control_id: CTRL_1_ID, auditor_review_status: "approved" },
          {
            control_id: CTRL_2_ID,
            auditor_review_status: "approved",
            auditor_override_maturity: 1,
            auditor_override_reason: "Open medium finding observed on production app",
          },
        ],
      })
      .expect(200);

    const blocked = await request(app)
      .post(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/finalize`)
      .set("Authorization", `Bearer ${TOKENS.auditor}`)
      .send({ auditor_summary: "Final review completed across all controls." });

    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe("UNREVIEWED_CONTROLS_PENDING");
    expect(blocked.body.details.control_ids).toEqual([CTRL_3_ID]);

    // Approve the final pending control
    await request(app)
      .post(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/review`)
      .set("Authorization", `Bearer ${TOKENS.auditor}`)
      .send({
        control_reviews: [{ control_id: CTRL_3_ID, auditor_review_status: "approved" }],
      })
      .expect(200);

    const finalized = await request(app)
      .post(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/finalize`)
      .set("Authorization", `Bearer ${TOKENS.auditor}`)
      .send({ auditor_summary: "Final review completed across all controls." });

    expect(finalized.status).toBe(200);
    expect(finalized.body.assessment.status).toBe("finalized");

    const report = await getAssessmentReport(ORG_ID, assessmentId);
    expect(report.reviewSummary).toEqual({
      totalControls: 3,
      reviewedControls: 3,
      approvedControls: 3,
      overriddenControls: 1,
      notApplicableControls: 1,
    });
  });

  it("writes audit_logs for control updates, evidence link, and evidence unlink", async () => {
    const assessmentId = await createDraftAssessment();

    const updateRes = await request(app)
      .put(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/controls/${CTRL_1_ID}`)
      .set("Authorization", `Bearer ${TOKENS.lead}`)
      .send({ claimed_maturity: 3, contributor_note: "Enforced via SSO" });
    expect(updateRes.status).toBe(200);

    const linkRes = await request(app)
      .post(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/controls/${CTRL_1_ID}/evidence`)
      .set("Authorization", `Bearer ${TOKENS.lead}`)
      .send({ evidence_id: EVIDENCE_ID });
    expect(linkRes.status).toBe(200);

    const unlinkRes = await request(app)
      .delete(
        `/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/controls/${CTRL_1_ID}/evidence/${EVIDENCE_ID}`
      )
      .set("Authorization", `Bearer ${TOKENS.lead}`);
    expect(unlinkRes.status).toBe(200);

    const caId = updateRes.body.controlAssessment.id;
    const logs = ensureTable("audit_logs");

    const updateLog = logs.find((l) => l.action === "CONTROL_ASSESSMENT_UPDATED");
    expect(updateLog).toBeDefined();
    expect(updateLog?.entity_type).toBe("control_assessment");
    expect(updateLog?.entity_id).toBe(caId);
    expect((updateLog?.before_json as Row).claimed_maturity).toBeNull();
    expect((updateLog?.after_json as Row)).toMatchObject({
      assessment_id: assessmentId,
      control_id: CTRL_1_ID,
      claimed_maturity: 3,
      contributor_note: "Enforced via SSO",
    });

    const linkLog = logs.find((l) => l.action === "CONTROL_EVIDENCE_LINKED");
    expect(linkLog).toBeDefined();
    expect(linkLog?.entity_type).toBe("control_assessment");
    expect(linkLog?.entity_id).toBe(caId);
    expect(linkLog?.after_json).toEqual({
      assessment_id: assessmentId,
      control_id: CTRL_1_ID,
      evidence_id: EVIDENCE_ID,
    });

    const unlinkLog = logs.find((l) => l.action === "CONTROL_EVIDENCE_UNLINKED");
    expect(unlinkLog).toBeDefined();
    expect(unlinkLog?.entity_type).toBe("control_assessment");
    expect(unlinkLog?.entity_id).toBe(caId);
    expect(unlinkLog?.before_json).toEqual({
      assessment_id: assessmentId,
      control_id: CTRL_1_ID,
      evidence_id: EVIDENCE_ID,
    });
  });

  it("returns excludedProdAssets with open and high/critical finding counts and open_findings_count on assetSnapshots", async () => {
    const assessmentId = await createDraftAssessment([ASSET_IN_SCOPE_ID]);

    const res = await request(app)
      .get(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}`)
      .set("Authorization", `Bearer ${TOKENS.lead}`);

    expect(res.status).toBe(200);
    expect(res.body.assetSnapshots).toHaveLength(1);
    expect(res.body.assetSnapshots[0].source_asset_id).toBe(ASSET_IN_SCOPE_ID);
    expect(res.body.assetSnapshots[0].open_findings_count).toBe(1);

    expect(res.body.excludedProdAssets).toHaveLength(1);
    expect(res.body.excludedProdAssets[0]).toMatchObject({
      id: ASSET_EXCLUDED_PROD_ID,
      name: "Excluded Prod API",
      asset_type: "api",
      url: "https://api.example.com",
      environment: "prod",
      open_findings_count: 3,
      high_or_critical_findings_count: 2,
    });
  });

  it("DELETE /assessments/:id allows deleting drafts for admin/lead, blocks contributor/auditor (403) and non-draft (409)", async () => {
    const draftId = await createDraftAssessment();

    await request(app)
      .delete(`/api/v1/orgs/${ORG_ID}/assessments/${draftId}`)
      .set("Authorization", `Bearer ${TOKENS.contrib}`)
      .expect(403);

    await request(app)
      .delete(`/api/v1/orgs/${ORG_ID}/assessments/${draftId}`)
      .set("Authorization", `Bearer ${TOKENS.auditor}`)
      .expect(403);

    const delRes = await request(app)
      .delete(`/api/v1/orgs/${ORG_ID}/assessments/${draftId}`)
      .set("Authorization", `Bearer ${TOKENS.admin}`);
    expect(delRes.status).toBe(200);
    expect(delRes.body.success).toBe(true);
    expect(ensureTable("assessments").find((a) => a.id === draftId)).toBeUndefined();
    expect(ensureTable("audit_logs").some((l) => l.action === "ASSESSMENT_DELETED" && l.entity_id === draftId)).toBe(true);

    // Submitted and finalized assessments cannot be deleted
    const subId = await createDraftAssessment();
    await answerAllControlsAndSubmit(subId);
    const delSubmitted = await request(app)
      .delete(`/api/v1/orgs/${ORG_ID}/assessments/${subId}`)
      .set("Authorization", `Bearer ${TOKENS.lead}`);
    expect(delSubmitted.status).toBe(409);

    // Approve all & finalize
    await request(app)
      .post(`/api/v1/orgs/${ORG_ID}/assessments/${subId}/review`)
      .set("Authorization", `Bearer ${TOKENS.auditor}`)
      .send({
        control_reviews: [
          { control_id: CTRL_1_ID, auditor_review_status: "approved" },
          { control_id: CTRL_2_ID, auditor_review_status: "approved" },
          { control_id: CTRL_3_ID, auditor_review_status: "approved" },
        ],
      })
      .expect(200);
    await request(app)
      .post(`/api/v1/orgs/${ORG_ID}/assessments/${subId}/finalize`)
      .set("Authorization", `Bearer ${TOKENS.auditor}`)
      .send({ auditor_summary: "Approved all controls for Q2." })
      .expect(200);

    const delFinalized = await request(app)
      .delete(`/api/v1/orgs/${ORG_ID}/assessments/${subId}`)
      .set("Authorization", `Bearer ${TOKENS.admin}`);
    expect(delFinalized.status).toBe(409);
  });

  it("POST /assessments/:id/withdraw moves submitted -> draft, clears submitted fields & resets auditor reviews, rejects draft/finalized", async () => {
    const assessmentId = await createDraftAssessment();

    // Draft cannot be withdrawn
    const withdrawDraft = await request(app)
      .post(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/withdraw`)
      .set("Authorization", `Bearer ${TOKENS.lead}`);
    expect(withdrawDraft.status).toBe(409);

    await answerAllControlsAndSubmit(assessmentId);

    // Auditor approves & overrides one control before withdrawal
    await request(app)
      .post(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/review`)
      .set("Authorization", `Bearer ${TOKENS.auditor}`)
      .send({
        control_reviews: [
          {
            control_id: CTRL_1_ID,
            auditor_review_status: "approved",
            auditor_override_maturity: 2,
            auditor_override_reason: "Temporary override before resubmission check",
          },
          { control_id: CTRL_2_ID, auditor_review_status: "approved" },
        ],
      })
      .expect(200);

    const withdrawRes = await request(app)
      .post(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/withdraw`)
      .set("Authorization", `Bearer ${TOKENS.admin}`);
    expect(withdrawRes.status).toBe(200);
    expect(withdrawRes.body.assessment.status).toBe("draft");
    expect(withdrawRes.body.assessment.submitted_by).toBeNull();
    expect(withdrawRes.body.assessment.submitted_at).toBeNull();

    const cas = ensureTable("control_assessments").filter(
      (ca) => ca.assessment_id === assessmentId
    );
    expect(cas).toHaveLength(3);
    for (const ca of cas) {
      expect(ca.auditor_review_status).toBe("pending");
      expect(ca.auditor_override_maturity).toBeNull();
      expect(ca.auditor_override_reason).toBeNull();
    }

    expect(
      ensureTable("assessment_editors").some(
        (e) => e.assessment_id === assessmentId && e.user_id === ADMIN_ID
      )
    ).toBe(true);
    expect(
      ensureTable("audit_logs").some(
        (l) => l.action === "ASSESSMENT_WITHDRAWN" && l.entity_id === assessmentId
      )
    ).toBe(true);

    // Finalized cannot be withdrawn
    await request(app)
      .post(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/submit`)
      .set("Authorization", `Bearer ${TOKENS.lead}`)
      .expect(200);
    await request(app)
      .post(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/review`)
      .set("Authorization", `Bearer ${TOKENS.auditor}`)
      .send({
        control_reviews: [
          { control_id: CTRL_1_ID, auditor_review_status: "approved" },
          { control_id: CTRL_2_ID, auditor_review_status: "approved" },
          { control_id: CTRL_3_ID, auditor_review_status: "approved" },
        ],
      })
      .expect(200);
    await request(app)
      .post(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/finalize`)
      .set("Authorization", `Bearer ${TOKENS.auditor}`)
      .send({ auditor_summary: "Approved all controls after resubmit." })
      .expect(200);

    const withdrawFinalized = await request(app)
      .post(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/withdraw`)
      .set("Authorization", `Bearer ${TOKENS.lead}`);
    expect(withdrawFinalized.status).toBe(409);
  });
});
