import crypto from "crypto";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;

interface Filter {
  type: "eq" | "in";
  col: string;
  val: unknown;
}

const store = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  usersByToken: new Map<string, { id: string; email: string }>(),
  onUpdate: null as ((table: string) => void) | null,
}));

function ensureTable(table: string): Row[] {
  if (!store.tables[table]) {
    store.tables[table] = [];
  }
  return store.tables[table];
}

function resetStore() {
  for (const key of Object.keys(store.tables)) {
    delete store.tables[key];
  }
  store.usersByToken.clear();
  store.onUpdate = null;
}

function matchesFilters(row: Row, filters: Filter[]): boolean {
  return filters.every((f) => {
    if (f.type === "eq") return row[f.col] === f.val;
    if (f.type === "in") return Array.isArray(f.val) && f.val.includes(row[f.col]);
    return false;
  });
}

function createQueryBuilder(table: string) {
  let operation: "select" | "insert" | "upsert" | "update" | "delete" = "select";
  let payload: Row | Row[] | null = null;
  let upsertConflictCols: string[] = [];
  let upsertIgnoreDuplicates = false;
  let orderBy: { col: string; ascending: boolean } | null = null;
  let rangeWindow: { from: number; to: number } | null = null;
  let limitCount: number | null = null;
  let cardinality: "many" | "single" | "maybeSingle" = "many";
  const filters: Filter[] = [];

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
      if (cardinality === "single") {
        return { data: inserted[0], error: null };
      }
      if (cardinality === "maybeSingle") {
        return { data: inserted[0] ?? null, error: null };
      }
      return { data: inserted, error: null };
    }

    if (operation === "upsert") {
      const items = Array.isArray(payload) ? payload : [payload!];
      const saved: Row[] = [];
      for (const item of items) {
        const existing =
          upsertConflictCols.length > 0
            ? rows.find((r) =>
                upsertConflictCols.every((col) => r[col] === item[col])
              )
            : undefined;
        if (existing) {
          if (!upsertIgnoreDuplicates) {
            Object.assign(existing, item);
          }
          saved.push(existing);
        } else {
          const row: Row = {
            id: item.id ?? crypto.randomUUID(),
            ...item,
          };
          rows.push(row);
          saved.push(row);
        }
      }
      if (cardinality === "single") {
        return { data: saved[0], error: null };
      }
      if (cardinality === "maybeSingle") {
        return { data: saved[0] ?? null, error: null };
      }
      return { data: saved, error: null };
    }

    if (operation === "update") {
      store.onUpdate?.(table);
      const matched = rows.filter((row) => matchesFilters(row, filters));
      for (const row of matched) {
        Object.assign(row, payload);
      }
      if (cardinality === "single") {
        return matched.length === 1
          ? { data: matched[0], error: null }
          : { data: null, error: { message: "Expected single row" } };
      }
      if (cardinality === "maybeSingle") {
        return { data: matched[0] ?? null, error: null };
      }
      return { data: matched, error: null };
    }

    if (operation === "delete") {
      const remaining = rows.filter((row) => !matchesFilters(row, filters));
      const deleted = rows.filter((row) => matchesFilters(row, filters));
      store.tables[table] = remaining;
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
    if (limitCount !== null) result = result.slice(0, limitCount);

    if (cardinality === "single") {
      return result.length === 1
        ? { data: result[0], error: null }
        : { data: null, error: { message: "Expected single row" } };
    }
    if (cardinality === "maybeSingle") {
      return { data: result[0] ?? null, error: null };
    }
    return { data: result, error: null };
  };

  const builder: Record<string, unknown> = {
    select: () => builder,
    insert: (data: Row | Row[]) => {
      operation = "insert";
      payload = data;
      return builder;
    },
    upsert: (
      data: Row | Row[],
      opts?: { onConflict?: string; ignoreDuplicates?: boolean }
    ) => {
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
    order: (col: string, opts?: { ascending?: boolean }) => {
      orderBy = { col, ascending: opts?.ascending ?? true };
      return builder;
    },
    range: (from: number, to: number) => {
      rangeWindow = { from, to };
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
    then: (
      onFulfilled?: (v: unknown) => unknown,
      onRejected?: (e: unknown) => unknown
    ) => execute().then(onFulfilled, onRejected),
  };

  return builder;
}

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
    storage: {
      from: vi.fn(() => ({
        upload: vi.fn(async () => ({ data: { path: "mock" }, error: null })),
        remove: vi.fn(async () => ({ data: [], error: null })),
        createSignedUrl: vi.fn(async () => ({
          data: { signedUrl: "https://signed.example.test/file" },
          error: null,
        })),
      })),
    },
  },
}));

import { createApp } from "../../src/index";
import { registerAssessmentFinalizedHook } from "../../src/modules/assessments/assessment.service";

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const ORG2_ID = "11111111-1111-4111-8111-222222222222";
const LEAD_ID = "22222222-2222-4222-8222-222222222222";
const CONTRIB_ID = "33333333-3333-4333-8333-333333333333";
const AUDITOR_ID = "44444444-4444-4444-8444-444444444444";
const EDITOR_AUDITOR_ID = "55555555-5555-4555-8555-555555555555";

const FRAMEWORK_ID = "aaaa0000-0000-4000-8000-000000000001";
const DOMAIN_GV_ID = "bbbb0000-0000-4000-8000-000000000001";
const DOMAIN_PR_ID = "bbbb0000-0000-4000-8000-000000000002";
const REQ_1_ID = "cccc0000-0000-4000-8000-000000000001";
const REQ_2_ID = "cccc0000-0000-4000-8000-000000000002";
const CTRL_1_ID = "dddd0000-0000-4000-8000-000000000001";
const CTRL_2_ID = "dddd0000-0000-4000-8000-000000000002";
const ASSET_1_ID = "eeee0000-0000-4000-8000-000000000001";
const SCAN_1_ID = "ffff0000-0000-4000-8000-000000000001";
const EVIDENCE_1_ID = "99990000-0000-4000-8000-000000000001";

function authHeader(token: string) {
  return { Authorization: `Bearer ${token}` };
}

function seedBaseFixtures() {
  store.usersByToken.set("lead-tok", { id: LEAD_ID, email: "lead@assetra.io" });
  store.usersByToken.set("contrib-tok", {
    id: CONTRIB_ID,
    email: "contrib@assetra.io",
  });
  store.usersByToken.set("auditor-tok", {
    id: AUDITOR_ID,
    email: "auditor@assetra.io",
  });
  store.usersByToken.set("editor-auditor-tok", {
    id: EDITOR_AUDITOR_ID,
    email: "dual@assetra.io",
  });

  ensureTable("organizations").push(
    { id: ORG_ID, name: "Acme Corp", slug: "acme-corp" },
    { id: ORG2_ID, name: "Beta Corp", slug: "beta-corp" }
  );

  ensureTable("organization_members").push(
    {
      organization_id: ORG_ID,
      user_id: LEAD_ID,
      role: "security_lead",
      audience_tag: null,
    },
    {
      organization_id: ORG_ID,
      user_id: CONTRIB_ID,
      role: "contributor",
      audience_tag: "technical",
    },
    {
      organization_id: ORG_ID,
      user_id: AUDITOR_ID,
      role: "auditor",
      audience_tag: null,
    },
    {
      organization_id: ORG_ID,
      user_id: EDITOR_AUDITOR_ID,
      role: "auditor",
      audience_tag: null,
    },
    {
      organization_id: ORG2_ID,
      user_id: AUDITOR_ID,
      role: "auditor",
      audience_tag: null,
    }
  );

  ensureTable("frameworks").push({
    id: FRAMEWORK_ID,
    code: "nist_csf_2",
    name: "NIST CSF 2.0",
    version: "2.0",
    is_active: true,
  });

  ensureTable("framework_domains").push(
    {
      id: DOMAIN_GV_ID,
      framework_id: FRAMEWORK_ID,
      code: "GV",
      name: "Govern",
      sort_order: 1,
    },
    {
      id: DOMAIN_PR_ID,
      framework_id: FRAMEWORK_ID,
      code: "PR",
      name: "Protect",
      sort_order: 2,
    }
  );

  ensureTable("framework_requirements").push(
    {
      id: REQ_1_ID,
      domain_id: DOMAIN_PR_ID,
      code: "PR.DS-01",
      title: "Data-at-rest protection",
      description: "Protect stored data",
    },
    {
      id: REQ_2_ID,
      domain_id: DOMAIN_GV_ID,
      code: "GV.PO-01",
      title: "Security policy",
      description: "Establish policy",
    }
  );

  ensureTable("controls").push(
    {
      id: CTRL_1_ID,
      code: "TLS-01",
      title: "TLS Configuration",
      plain_question: "Is TLS enforced?",
      audience_tag: "technical",
      applicable_asset_types: ["web_app", "api"],
      scoping_tags: ["has_public_web"],
      rubric_json: { "1": "None", "5": "Optimized" },
      weight: 2.0,
      default_target_maturity: 3.0,
    },
    {
      id: CTRL_2_ID,
      code: "POL-01",
      title: "Information Security Policy",
      plain_question: "Is a policy approved?",
      audience_tag: "governance",
      applicable_asset_types: ["saas"],
      scoping_tags: ["has_policy"],
      rubric_json: { "1": "None", "5": "Optimized" },
      weight: 1.0,
      default_target_maturity: 3.0,
    }
  );

  ensureTable("control_framework_mappings").push(
    { control_id: CTRL_1_ID, requirement_id: REQ_1_ID },
    { control_id: CTRL_2_ID, requirement_id: REQ_2_ID }
  );

  ensureTable("organization_assets").push({
    id: ASSET_1_ID,
    organization_id: ORG_ID,
    name: "Customer Portal",
    asset_type: "web_app",
    url: "https://portal.acme.test",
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

  ensureTable("asset_scans").push({
    id: SCAN_1_ID,
    organization_id: ORG_ID,
    asset_id: ASSET_1_ID,
    scan_profile: "passive_only",
    target_url: "https://portal.acme.test",
    resolved_ip: "93.184.216.34",
    score: 65,
    summary_counts_json: { critical: 0, high: 1, medium: 0, low: 0 },
    observations_json: {},
    diff_from_scan_id: null,
    diff_json: null,
    triggered_by: LEAD_ID,
    scanned_at: "2026-02-15T12:00:00.000Z",
  });

  ensureTable("evidence_artifacts").push({
    id: EVIDENCE_1_ID,
    organization_id: ORG_ID,
    title: "TLS Hardening Report",
    doc_type: "report",
    storage_path: `org/${ORG_ID}/evidence/${EVIDENCE_1_ID}.pdf`,
    original_filename: "tls-report.pdf",
    mime_type: "application/pdf",
    size_bytes: 2048,
    sha256_hash: "abc123def456",
    evidence_date: "2026-02-01",
    expires_at: "2027-02-01",
    auditor_status: "pending",
    auditor_note: null,
    verified_by: null,
    verified_at: null,
    uploaded_by: LEAD_ID,
    created_at: "2026-02-01T00:00:00.000Z",
  });
}

describe("M3 Task 3: Unified Assessments API, State Machine & Auditor Queue", () => {
  const app = createApp();

  beforeEach(() => {
    resetStore();
    seedBaseFixtures();
  });

  async function createDraftAssessment() {
    const res = await request(app)
      .post(`/api/v1/orgs/${ORG_ID}/assessments`)
      .set(authHeader("lead-tok"))
      .send({
        title: "Q1 2026 NIST CSF 2.0",
        framework_code: "nist_csf_2",
        period_start: "2026-01-01",
        period_end: "2026-03-31",
        target_maturity_default: 3.0,
      });
    expect(res.status).toBe(201);
    return res.body.assessment.id as string;
  }

  it("creates assessment, seeds controls & snapshots, rejects overlapping periods, and hydrates detail", async () => {
    const assessmentId = await createDraftAssessment();

    const overlapRes = await request(app)
      .post(`/api/v1/orgs/${ORG_ID}/assessments`)
      .set(authHeader("lead-tok"))
      .send({
        title: "Overlapping Assessment",
        period_start: "2026-03-01",
        period_end: "2026-06-30",
      });
    expect(overlapRes.status).toBe(409);
    expect(overlapRes.body.code).toBe("PERIOD_OVERLAP");

    const detailRes = await request(app)
      .get(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}`)
      .set(authHeader("lead-tok"));
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.controls).toHaveLength(2);
    expect(detailRes.body.assetSnapshots).toHaveLength(1);
    expect(detailRes.body.domains).toHaveLength(2);
    const tlsControl = detailRes.body.controls.find(
      (c: Row) => c.id === CTRL_1_ID
    );
    expect(tlsControl.id).toBe(CTRL_1_ID);
    expect(tlsControl.code).toBe("TLS-01");
    expect(tlsControl.domain_code).toBe("PR");
    expect(tlsControl.domain_id).toBe(DOMAIN_PR_ID);
    expect(tlsControl.default_target_maturity).toBe(3);
    expect(tlsControl.controlAssessment).toBeDefined();
    expect(tlsControl.controlAssessment.control_id).toBe(CTRL_1_ID);
    expect(tlsControl.requirements).toHaveLength(1);
    expect(detailRes.body.assetSnapshots[0].asset_id).toBe(ASSET_1_ID);
    expect(detailRes.body.assetSnapshots[0].name).toBe("Customer Portal");
    expect(detailRes.body.assetSnapshots[0].latest_scan_score).toBe(65);
    expect(detailRes.body.assetSnapshots[0].latest_scan_at).toBe(
      "2026-02-15T12:00:00.000Z"
    );
    expect(detailRes.body.domains[0].domain_code).toBe("GV");
    expect(detailRes.body.domains[0].domain_name).toBe("Govern");
  });

  it("enforces historical SoD even when last_edited_by is overwritten (Review Focus #2)", async () => {
    const assessmentId = await createDraftAssessment();

    // Seed an assessment_editors row directly to simulate a user who previously edited then got auditor role
    ensureTable("assessment_editors").push({
      assessment_id: assessmentId,
      user_id: EDITOR_AUDITOR_ID,
      first_action: "control_edit",
      recorded_at: new Date().toISOString(),
    });

    // User B (security_lead) edits Control 1 & Control 2, overwriting last_edited_by
    const edit1 = await request(app)
      .put(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/controls/${CTRL_1_ID}`)
      .set(authHeader("lead-tok"))
      .send({ claimed_maturity: 2 });
    expect(edit1.status).toBe(200);
    expect(edit1.body.controlAssessment.last_edited_by).toBe(LEAD_ID);

    const edit2 = await request(app)
      .put(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/controls/${CTRL_2_ID}`)
      .set(authHeader("lead-tok"))
      .send({ claimed_maturity: 2 });
    expect(edit2.status).toBe(200);

    const submitRes = await request(app)
      .post(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/submit`)
      .set(authHeader("lead-tok"));
    expect(submitRes.status).toBe(200);
    expect(submitRes.body.assessment.status).toBe("submitted");

    // User A (in assessment_editors with auditor role) tries to review -> 403 SoD violation
    const reviewRes = await request(app)
      .post(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/review`)
      .set(authHeader("editor-auditor-tok"))
      .send({
        control_reviews: [
          {
            control_id: CTRL_1_ID,
            auditor_review_status: "approved",
          },
        ],
      });
    expect(reviewRes.status).toBe(403);
    expect(reviewRes.body.code).toBe("SEPARATION_OF_DUTIES_VIOLATION");

    // User A tries to finalize -> 403 SoD violation
    const finalizeRes = await request(app)
      .post(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/finalize`)
      .set(authHeader("editor-auditor-tok"))
      .send({ auditor_summary: "Attempting self-finalization." });
    expect(finalizeRes.status).toBe(403);
    expect(finalizeRes.body.code).toBe("SEPARATION_OF_DUTIES_VIOLATION");
  });

  it("blocks finalize when maturity >= 3 control has pending evidence, then succeeds once verified and freezes snapshot (Review Focus #3)", async () => {
    const finalizedHook = vi.fn(async () => {});
    const unregister = registerAssessmentFinalizedHook(finalizedHook);

    try {
      const assessmentId = await createDraftAssessment();

      await request(app)
        .put(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/controls/${CTRL_1_ID}`)
        .set(authHeader("lead-tok"))
        .send({ claimed_maturity: 3 });

      await request(app)
        .post(
          `/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/controls/${CTRL_1_ID}/evidence`
        )
        .set(authHeader("lead-tok"))
        .send({ evidence_id: EVIDENCE_1_ID });

      await request(app)
        .put(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/controls/${CTRL_2_ID}`)
        .set(authHeader("lead-tok"))
        .send({ claimed_maturity: 2 });

      const submitRes = await request(app)
        .post(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/submit`)
        .set(authHeader("lead-tok"));
      expect(submitRes.status).toBe(200);

      // Pending evidence blocks finalization
      const blockedFinalize = await request(app)
        .post(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/finalize`)
        .set(authHeader("auditor-tok"))
        .send({ auditor_summary: "Everything looks good pending evidence." });
      expect(blockedFinalize.status).toBe(409);
      expect(blockedFinalize.body.code).toBe("UNVERIFIED_EVIDENCE_PENDING");

      // Auditor verifies the evidence artifact via evidence API (triggers hook)
      const verifyRes = await request(app)
        .patch(`/api/v1/orgs/${ORG_ID}/evidence/${EVIDENCE_1_ID}/verify`)
        .set(authHeader("auditor-tok"))
        .send({ auditor_status: "verified", auditor_note: "Checked TLS config" });
      expect(verifyRes.status).toBe(200);

      // Verify linkedEvidence shape includes is_expired on GET /assessments/:id
      const detailWithEvidence = await request(app)
        .get(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}`)
        .set(authHeader("lead-tok"));
      expect(detailWithEvidence.status).toBe(200);
      const ctrlWithEv = detailWithEvidence.body.controls.find(
        (c: Row) => c.id === CTRL_1_ID
      );
      expect(ctrlWithEv.linkedEvidence).toHaveLength(1);
      expect(ctrlWithEv.linkedEvidence[0].is_expired).toBe(false);

      // Approve all controls explicitly (every control must be reviewed before finalization)
      const approveAllRes = await request(app)
        .post(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/review`)
        .set(authHeader("auditor-tok"))
        .send({
          control_reviews: [
            { control_id: CTRL_1_ID, auditor_review_status: "approved" },
            { control_id: CTRL_2_ID, auditor_review_status: "approved" },
          ],
        });
      expect(approveAllRes.status).toBe(200);

      // Now finalize succeeds once evidence is verified and all controls are reviewed
      const finalizeRes = await request(app)
        .post(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/finalize`)
        .set(authHeader("auditor-tok"))
        .send({ auditor_summary: "Finalized after verifying TLS evidence." });
      expect(finalizeRes.status).toBe(200);
      expect(finalizeRes.body.assessment.status).toBe("finalized");
      expect(finalizeRes.body.assessment.finalized_by).toBe(AUDITOR_ID);
      expect(finalizeRes.body.assessment.overall_maturity).toBeTypeOf("number");
      expect(finalizeRes.body.assessment.overall_risk_tier).toBeDefined();
      expect(finalizeRes.body.domains[0].domain_code).toBe("GV");
      expect(finalizeRes.body.domains[0].domain_id).toBe(DOMAIN_GV_ID);
      expect(finalizeRes.body.domains[0].domain_name).toBe("Govern");
      expect(finalizedHook).toHaveBeenCalledWith(assessmentId, ORG_ID);

      // Confirm evidence_snapshot_json is frozen on control_assessments
      const caRow = ensureTable("control_assessments").find(
        (r) => r.assessment_id === assessmentId && r.control_id === CTRL_1_ID
      );
      expect(Array.isArray(caRow?.evidence_snapshot_json)).toBe(true);
      expect((caRow?.evidence_snapshot_json as Row[])[0].sha256_hash).toBe(
        "abc123def456"
      );

      // Post-finalization immutability (Review Focus #5)
      const mutCtrl = await request(app)
        .put(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/controls/${CTRL_1_ID}`)
        .set(authHeader("lead-tok"))
        .send({ claimed_maturity: 1 });
      expect(mutCtrl.status).toBe(409);
      expect(mutCtrl.body.code).toBe("ASSESSMENT_LOCKED");

      const mutScoping = await request(app)
        .patch(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/scoping`)
        .set(authHeader("lead-tok"))
        .send({ scoping_answers: { has_public_web: false } });
      expect(mutScoping.status).toBe(409);
      expect(mutScoping.body.code).toBe("ASSESSMENT_LOCKED");

      const mutSubmit = await request(app)
        .post(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/submit`)
        .set(authHeader("lead-tok"));
      expect(mutSubmit.status).toBe(409);
      expect(mutSubmit.body.code).toBe("ASSESSMENT_LOCKED");
    } finally {
      unregister();
    }
  });

  it("enforces partial unlock during revision_required (Review Focus #4)", async () => {
    const assessmentId = await createDraftAssessment();

    await request(app)
      .put(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/controls/${CTRL_1_ID}`)
      .set(authHeader("lead-tok"))
      .send({ claimed_maturity: 2 });
    await request(app)
      .put(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/controls/${CTRL_2_ID}`)
      .set(authHeader("lead-tok"))
      .send({ claimed_maturity: 2 });

    await request(app)
      .post(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/submit`)
      .set(authHeader("lead-tok"));

    const reviewRes = await request(app)
      .post(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/review`)
      .set(authHeader("auditor-tok"))
      .send({
        request_revision: true,
        control_reviews: [
          {
            control_id: CTRL_1_ID,
            auditor_review_status: "revision_required",
            auditor_comment: "Provide updated scan evidence.",
          },
          {
            control_id: CTRL_2_ID,
            auditor_review_status: "approved",
          },
        ],
      });
    expect(reviewRes.status).toBe(200);
    expect(reviewRes.body.assessment.status).toBe("revision_required");

    // Approved control is locked
    const lockedCtrlRes = await request(app)
      .put(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/controls/${CTRL_2_ID}`)
      .set(authHeader("lead-tok"))
      .send({ claimed_maturity: 1 });
    expect(lockedCtrlRes.status).toBe(409);
    expect(lockedCtrlRes.body.code).toBe("CONTROL_LOCKED_IN_REVISION");

    // Scoping is locked
    const lockedScopingRes = await request(app)
      .patch(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/scoping`)
      .set(authHeader("lead-tok"))
      .send({ scoping_answers: { has_public_web: false } });
    expect(lockedScopingRes.status).toBe(409);
    expect(lockedScopingRes.body.code).toBe("CONTROL_LOCKED_IN_REVISION");

    // Unlocked technical control can be edited by technical contributor
    const unlockedRes = await request(app)
      .put(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/controls/${CTRL_1_ID}`)
      .set(authHeader("contrib-tok"))
      .send({ claimed_maturity: 2, contributor_note: "Updated after feedback" });
    expect(unlockedRes.status).toBe(200);
    expect(unlockedRes.body.controlAssessment.contributor_note).toBe(
      "Updated after feedback"
    );

    // Resubmitting transitions back to submitted
    const resubmitRes = await request(app)
      .post(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/submit`)
      .set(authHeader("lead-tok"));
    expect(resubmitRes.status).toBe(200);
    expect(resubmitRes.body.assessment.status).toBe("submitted");

    // Cannot finalize while CTRL_1 is still marked revision_required
    const blockedFinalize = await request(app)
      .post(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/finalize`)
      .set(authHeader("auditor-tok"))
      .send({ auditor_summary: "Trying to finalize before clearing revision." });
    expect(blockedFinalize.status).toBe(409);
    expect(blockedFinalize.body.code).toBe("REVISION_CONTROLS_OPEN");
  });

  it("blocks finalize on EVIDENCE_CONFLICT until auditor approves cap or applies >=15-char R5 override", async () => {
    // Add an open high severity TLS-01 finding on the high-CIA prod asset
    ensureTable("asset_scan_findings").push({
      id: "aaaa1111-1111-4111-8111-111111111111",
      scan_id: SCAN_1_ID,
      organization_id: ORG_ID,
      asset_id: ASSET_1_ID,
      control_code: "TLS-01",
      finding_type: "weak_tls",
      severity: "high",
      title: "Weak TLS cipher suite",
      description: "Legacy cipher enabled",
      remediation_hint: "Disable TLS 1.0/1.1",
      evidence_detail_json: {},
      status: "open",
    });

    // Verify evidence so UNVERIFIED_EVIDENCE_PENDING doesn't interfere
    const ev = ensureTable("evidence_artifacts").find((e) => e.id === EVIDENCE_1_ID);
    ev!.auditor_status = "verified";

    const assessmentId = await createDraftAssessment();

    await request(app)
      .put(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/controls/${CTRL_1_ID}`)
      .set(authHeader("lead-tok"))
      .send({ claimed_maturity: 4 });
    await request(app)
      .post(
        `/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/controls/${CTRL_1_ID}/evidence`
      )
      .set(authHeader("lead-tok"))
      .send({ evidence_id: EVIDENCE_1_ID });
    await request(app)
      .put(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/controls/${CTRL_2_ID}`)
      .set(authHeader("lead-tok"))
      .send({ claimed_maturity: 2 });

    await request(app)
      .post(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/submit`)
      .set(authHeader("lead-tok"));

    // Blocked by unresolved EVIDENCE_CONFLICT
    const blockedRes = await request(app)
      .post(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/finalize`)
      .set(authHeader("auditor-tok"))
      .send({ auditor_summary: "Attempting finalize with open conflict." });
    expect(blockedRes.status).toBe(409);
    expect(blockedRes.body.code).toBe("UNRESOLVED_EVIDENCE_CONFLICTS");

    // Short override reason (<15 chars) rejected with 422
    const shortReasonRes = await request(app)
      .post(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/review`)
      .set(authHeader("auditor-tok"))
      .send({
        control_reviews: [
          {
            control_id: CTRL_1_ID,
            auditor_review_status: "approved",
            auditor_override_maturity: 3.0,
            auditor_override_reason: "too short",
          },
        ],
      });
    expect(shortReasonRes.status).toBe(422);

    // Valid R5 override with >=15-char reason allows finalize and keeps EVIDENCE_CONFLICT flag
    const overrideRes = await request(app)
      .post(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/review`)
      .set(authHeader("auditor-tok"))
      .send({
        control_reviews: [
          {
            control_id: CTRL_1_ID,
            auditor_review_status: "approved",
            auditor_override_maturity: 3.0,
            auditor_override_reason:
              "Compensating WAF TLS termination verified manually.",
          },
          {
            control_id: CTRL_2_ID,
            auditor_review_status: "approved",
          },
        ],
      });
    expect(overrideRes.status).toBe(200);

    const finalizeRes = await request(app)
      .post(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/finalize`)
      .set(authHeader("auditor-tok"))
      .send({ auditor_summary: "Finalized with documented auditor override." });
    expect(finalizeRes.status).toBe(200);
    expect(finalizeRes.body.assessment.status).toBe("finalized");

    const caRow = ensureTable("control_assessments").find(
      (r) => r.assessment_id === assessmentId && r.control_id === CTRL_1_ID
    );
    expect(caRow?.effective_maturity).toBe(3);
    expect(caRow?.flags_json).toContain("EVIDENCE_CONFLICT");
  });

  it("orders auditor queue across orgs by (conflicts + unverified) desc, submitted_at asc", async () => {
    const a1Id = "10000000-0000-4000-8000-000000000001";
    const a2Id = "10000000-0000-4000-8000-000000000002";
    const a3Id = "10000000-0000-4000-8000-000000000003";

    ensureTable("assessments").push(
      {
        id: a1Id,
        organization_id: ORG_ID,
        framework_id: FRAMEWORK_ID,
        title: "Acme Older Clean",
        period_start: "2025-01-01",
        period_end: "2025-03-31",
        scoping_answers_json: {},
        target_maturity_default: 3.0,
        status: "submitted",
        created_by: LEAD_ID,
        submitted_at: "2026-01-01T00:00:00.000Z",
      },
      {
        id: a2Id,
        organization_id: ORG2_ID,
        framework_id: FRAMEWORK_ID,
        title: "Beta High Risk",
        period_start: "2026-01-01",
        period_end: "2026-03-31",
        scoping_answers_json: {},
        target_maturity_default: 3.0,
        status: "submitted",
        created_by: LEAD_ID,
        submitted_at: "2026-02-01T00:00:00.000Z",
      },
      {
        id: a3Id,
        organization_id: ORG_ID,
        framework_id: FRAMEWORK_ID,
        title: "Acme Newer Clean",
        period_start: "2025-04-01",
        period_end: "2025-06-30",
        scoping_answers_json: {},
        target_maturity_default: 3.0,
        status: "submitted",
        created_by: LEAD_ID,
        submitted_at: "2026-01-15T00:00:00.000Z",
      }
    );

    ensureTable("control_assessments").push(
      {
        id: crypto.randomUUID(),
        assessment_id: a2Id,
        organization_id: ORG2_ID,
        control_id: CTRL_1_ID,
        is_applicable: true,
        flags_json: ["EVIDENCE_CONFLICT", "STALE_EVIDENCE"],
      },
      {
        id: crypto.randomUUID(),
        assessment_id: a2Id,
        organization_id: ORG2_ID,
        control_id: CTRL_2_ID,
        is_applicable: true,
        flags_json: ["UNVERIFIED_CLAIM"],
      }
    );

    const res = await request(app)
      .get("/api/v1/auditor/queue")
      .set(authHeader("auditor-tok"));

    expect(res.status).toBe(200);
    expect(res.body.queue.map((item: Row) => item.id)).toEqual([a2Id, a1Id, a3Id]);
    expect(res.body.queue[0].organization_name).toBe("Beta Corp");
    expect(res.body.queue[0].conflicts_count).toBe(1);
    expect(res.body.queue[0].unverified_count).toBe(1);
    expect(res.body.queue[0].stale_count).toBe(1);
  });

  it("auto-excludes scoping-tagged controls and rejects contributor access to unassigned controls", async () => {
    const assessmentId = await createDraftAssessment();

    const scopingRes = await request(app)
      .patch(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/scoping`)
      .set(authHeader("lead-tok"))
      .send({ scoping_answers: { has_public_web: false } });
    expect(scopingRes.status).toBe(200);

    const detail = await request(app)
      .get(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}`)
      .set(authHeader("lead-tok"));
    const tlsCtrl = detail.body.controls.find((c: Row) => c.id === CTRL_1_ID);
    expect(tlsCtrl.controlAssessment.is_applicable).toBe(false);
    expect(tlsCtrl.controlAssessment.na_justification).toBe(
      "Excluded by scoping"
    );

    // Technical contributor cannot edit governance control POL-01
    const forbiddenRes = await request(app)
      .put(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/controls/${CTRL_2_ID}`)
      .set(authHeader("contrib-tok"))
      .send({ claimed_maturity: 2 });
    expect(forbiddenRes.status).toBe(403);
    expect(forbiddenRes.body.code).toBe("CONTROL_NOT_ASSIGNED");
  });
});

describe("M3 fix round 2: evidence delete lock and atomic transitions", () => {
  const app = createApp();

  beforeEach(() => {
    resetStore();
    seedBaseFixtures();
  });

  async function createDraftAssessment() {
    const res = await request(app)
      .post(`/api/v1/orgs/${ORG_ID}/assessments`)
      .set(authHeader("lead-tok"))
      .send({
        title: "Q1 2026 NIST CSF 2.0",
        framework_code: "nist_csf_2",
        period_start: "2026-01-01",
        period_end: "2026-03-31",
        target_maturity_default: 3.0,
      });
    expect(res.status).toBe(201);
    return res.body.assessment.id as string;
  }

  function assessmentRow(assessmentId: string): Row {
    return ensureTable("assessments").find((r) => r.id === assessmentId)!;
  }

  function controlRow(assessmentId: string, controlId: string): Row {
    return ensureTable("control_assessments").find(
      (r) => r.assessment_id === assessmentId && r.control_id === controlId
    )!;
  }

  async function claimAndLink(assessmentId: string, claimed: number) {
    const claimRes = await request(app)
      .put(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/controls/${CTRL_1_ID}`)
      .set(authHeader("lead-tok"))
      .send({ claimed_maturity: claimed });
    expect(claimRes.status).toBe(200);
    const linkRes = await request(app)
      .post(
        `/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/controls/${CTRL_1_ID}/evidence`
      )
      .set(authHeader("lead-tok"))
      .send({ evidence_id: EVIDENCE_1_ID });
    expect(linkRes.status).toBe(200);
  }

  function deleteEvidenceRequest() {
    return request(app)
      .delete(`/api/v1/orgs/${ORG_ID}/evidence/${EVIDENCE_1_ID}`)
      .set(authHeader("lead-tok"));
  }

  function expectEvidenceAndLinkKept() {
    expect(
      ensureTable("evidence_artifacts").some((r) => r.id === EVIDENCE_1_ID)
    ).toBe(true);
    expect(
      ensureTable("control_assessment_evidence").some(
        (r) => r.evidence_id === EVIDENCE_1_ID
      )
    ).toBe(true);
  }

  it("blocks evidence delete with 409 EVIDENCE_LOCKED while the linked assessment is submitted", async () => {
    const assessmentId = await createDraftAssessment();
    await claimAndLink(assessmentId, 2);
    assessmentRow(assessmentId).status = "submitted";

    const res = await deleteEvidenceRequest();
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("EVIDENCE_LOCKED");
    expectEvidenceAndLinkKept();
  });

  it("blocks evidence delete in revision_required for approved or pending controls but allows revision_required controls", async () => {
    const assessmentId = await createDraftAssessment();
    await claimAndLink(assessmentId, 2);
    assessmentRow(assessmentId).status = "revision_required";

    for (const reviewStatus of ["approved", "pending"]) {
      controlRow(assessmentId, CTRL_1_ID).auditor_review_status = reviewStatus;
      const res = await deleteEvidenceRequest();
      expect(res.status).toBe(409);
      expect(res.body.code).toBe("EVIDENCE_LOCKED");
      expectEvidenceAndLinkKept();
    }

    controlRow(assessmentId, CTRL_1_ID).auditor_review_status =
      "revision_required";
    const okRes = await deleteEvidenceRequest();
    expect(okRes.status).toBe(200);
    expect(
      ensureTable("evidence_artifacts").some((r) => r.id === EVIDENCE_1_ID)
    ).toBe(false);
  });

  it("re-evaluates affected controls and records the actor as editor when evidence is deleted in draft", async () => {
    const verifyRes = await request(app)
      .patch(`/api/v1/orgs/${ORG_ID}/evidence/${EVIDENCE_1_ID}/verify`)
      .set(authHeader("auditor-tok"))
      .send({ auditor_status: "verified" });
    expect(verifyRes.status).toBe(200);

    const assessmentId = await createDraftAssessment();
    await claimAndLink(assessmentId, 3);
    expect(controlRow(assessmentId, CTRL_1_ID).effective_maturity).toBe(3);
    expect(controlRow(assessmentId, CTRL_1_ID).flags_json).not.toContain(
      "UNVERIFIED_CLAIM"
    );

    ensureTable("assessment_editors").length = 0;
    const res = await deleteEvidenceRequest();
    expect(res.status).toBe(200);

    const ca = controlRow(assessmentId, CTRL_1_ID);
    expect(ca.flags_json).toContain("UNVERIFIED_CLAIM");
    expect(ca.effective_maturity).toBe(2.5);
    expect(
      ensureTable("assessment_editors").some(
        (r) =>
          r.assessment_id === assessmentId &&
          r.user_id === LEAD_ID &&
          r.first_action === "control_edit"
      )
    ).toBe(true);
  });

  describe("atomic status transitions", () => {
    async function submittedAssessment() {
      const assessmentId = await createDraftAssessment();
      for (const controlId of [CTRL_1_ID, CTRL_2_ID]) {
        await request(app)
          .put(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/controls/${controlId}`)
          .set(authHeader("lead-tok"))
          .send({ claimed_maturity: 2 });
      }
      const submitRes = await request(app)
        .post(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/submit`)
        .set(authHeader("lead-tok"));
      expect(submitRes.status).toBe(200);
      return assessmentId;
    }

    function flipStatusOnControlWrite(assessmentId: string, status: string) {
      store.onUpdate = (table) => {
        if (table !== "control_assessments") return;
        store.onUpdate = null;
        assessmentRow(assessmentId).status = status;
      };
    }

    it("finalize loses to a concurrent finalize with 409 and fires no hook", async () => {
      const finalizedHook = vi.fn(async () => {});
      const unregister = registerAssessmentFinalizedHook(finalizedHook);
      try {
        const assessmentId = await submittedAssessment();
        await request(app)
          .post(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/review`)
          .set(authHeader("auditor-tok"))
          .send({
            control_reviews: [
              { control_id: CTRL_1_ID, auditor_review_status: "approved" },
              { control_id: CTRL_2_ID, auditor_review_status: "approved" },
            ],
          });
        flipStatusOnControlWrite(assessmentId, "finalized");

        const res = await request(app)
          .post(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/finalize`)
          .set(authHeader("auditor-tok"))
          .send({ auditor_summary: "Racing finalize." });

        expect(res.status).toBe(409);
        expect(res.body.code).toBe("INVALID_STATUS_TRANSITION");
        expect(assessmentRow(assessmentId).status).toBe("finalized");
        expect(assessmentRow(assessmentId).finalized_by).toBeUndefined();
        expect(finalizedHook).not.toHaveBeenCalled();
      } finally {
        unregister();
      }
    });

    it("review cannot move an assessment that was finalized meanwhile back to revision_required", async () => {
      const assessmentId = await submittedAssessment();
      flipStatusOnControlWrite(assessmentId, "finalized");

      const res = await request(app)
        .post(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/review`)
        .set(authHeader("auditor-tok"))
        .send({
          request_revision: true,
          control_reviews: [
            {
              control_id: CTRL_1_ID,
              auditor_review_status: "revision_required",
              auditor_comment: "Needs more detail.",
            },
          ],
        });

      expect(res.status).toBe(409);
      expect(res.body.code).toBe("INVALID_STATUS_TRANSITION");
      expect(assessmentRow(assessmentId).status).toBe("finalized");
    });

    it("submit loses to a concurrent submit with 409", async () => {
      const assessmentId = await createDraftAssessment();
      for (const controlId of [CTRL_1_ID, CTRL_2_ID]) {
        await request(app)
          .put(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/controls/${controlId}`)
          .set(authHeader("lead-tok"))
          .send({ claimed_maturity: 2 });
      }
      flipStatusOnControlWrite(assessmentId, "submitted");

      const res = await request(app)
        .post(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/submit`)
        .set(authHeader("lead-tok"));

      expect(res.status).toBe(409);
      expect(res.body.code).toBe("INVALID_STATUS_TRANSITION");
      expect(assessmentRow(assessmentId).submitted_by).toBeUndefined();
    });

    it("scoping update loses to a concurrent status change with 409", async () => {
      const assessmentId = await createDraftAssessment();
      flipStatusOnControlWrite(assessmentId, "submitted");

      const res = await request(app)
        .patch(`/api/v1/orgs/${ORG_ID}/assessments/${assessmentId}/scoping`)
        .set(authHeader("lead-tok"))
        .send({ scoping_answers: { has_public_web: false } });

      expect(res.status).toBe(409);
      expect(res.body.code).toBe("INVALID_STATUS_TRANSITION");
      expect(assessmentRow(assessmentId).scoping_answers_json).toEqual({});
    });
  });
});
