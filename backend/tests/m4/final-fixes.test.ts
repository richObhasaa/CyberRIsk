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
  failDeleteTables: new Set<string>(),
  failAuditActions: new Set<string>(),
  scanLimiterHits: [] as string[],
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
      if (store.failDeleteTables.has(table)) {
        return { data: null, error: { message: `delete from ${table} failed` } };
      }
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

vi.mock("../../src/middleware/rateLimit", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/middleware/rateLimit")>();
  return {
    ...actual,
    scanRateLimiter: (
      req: { originalUrl: string },
      _res: unknown,
      next: () => void
    ) => {
      store.scanLimiterHits.push(req.originalUrl);
      next();
    },
  };
});

vi.mock("../../src/modules/scanner/scanner.service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/modules/scanner/scanner.service")>();
  return {
    ...actual,
    runPassiveScan: (input: Parameters<typeof actual.runPassiveScan>[0]) =>
      actual.runPassiveScan({ ...input, deps: store.scanDeps }),
  };
});

import { createApp } from "../../src/index";
import { registerAssetScannedHook } from "../../src/modules/assets/asset.service";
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

function makeTarget(rawUrl: string): ResolvedTarget {
  const url = new URL(rawUrl);
  return { url, hostname: url.hostname, pinnedIp: "93.184.216.34", family: 4 };
}

type SiteState = "exposed" | "outage" | "healthy" | "blocked" | "expired";

function setSite(state: SiteState): void {
  const down = state === "outage" || state === "blocked";
  store.scanDeps = {
    resolveTarget: async (rawUrl: string) => makeTarget(rawUrl),
    fetchTarget:
      state === "outage"
        ? async () => {
            throw new Error("connect ECONNREFUSED");
          }
        : async (rawUrl: string) => ({
            finalUrl: new URL(rawUrl).href,
            statusCode: state === "blocked" ? 403 : 200,
            headers: CLEAN_HEADERS,
            hops: [new URL(rawUrl).href],
            pinnedIp: "93.184.216.34",
          }),
    probeTls: async () =>
      down
        ? { available: false, error: "connect ECONNREFUSED" }
        : {
            available: true,
            protocol: "TLSv1.3",
            authorized: true,
            daysRemaining: state === "expired" ? -3 : 120,
          },
    probeHttpRedirect: async () =>
      down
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

const OTHER_URL = "https://other.test/";

describe("M4 final fix wave", () => {
  const app = createApp();

  beforeEach(() => {
    for (const key of Object.keys(store.tables)) delete store.tables[key];
    store.usersByToken.clear();
    store.failInsertTables.clear();
    store.failDeleteTables.clear();
    store.failAuditActions.clear();
    store.scanLimiterHits.length = 0;
    seedBase();
    setSite("exposed");
  });

  const orgPath = `/api/v1/orgs/${ORG_ID}`;
  const scanPath = `${orgPath}/assets/${ASSET_1_ID}/scan`;
  const P1 = { start: "2026-01-01", end: "2026-03-31" };

  async function scan(site: SiteState, token = "lead-tok") {
    setSite(site);
    const res = await request(app).post(scanPath).set(auth(token));
    expect(res.status).toBe(201);
    return res;
  }

  async function createDraft(period = P1) {
    const created = await request(app)
      .post(`${orgPath}/assessments`)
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
    return { id, base: `${orgPath}/assessments/${id}` };
  }

  async function claim(base: string, maturity: number) {
    const res = await request(app)
      .put(`${base}/controls/${CTRL_1_ID}`)
      .set(auth("lead-tok"))
      .send({ claimed_maturity: maturity });
    expect(res.status).toBe(200);
  }

  const submit = (base: string) => request(app).post(`${base}/submit`).set(auth("lead-tok"));
  const approveCtrl = (base: string) =>
    request(app)
      .post(`${base}/review`)
      .set(auth("auditor-tok"))
      .send({
        control_reviews: [{ control_id: CTRL_1_ID, auditor_review_status: "approved" }],
      });
  const finalize = (base: string) =>
    request(app).post(`${base}/finalize`).set(auth("auditor-tok")).send({ auditor_summary: "Done after review." });

  const controlRow = (assessmentId: string) =>
    ensureTable("control_assessments").find(
      (r) => r.assessment_id === assessmentId && r.control_id === CTRL_1_ID
    ) as Row;
  const asset = () => ensureTable("organization_assets").find((a) => a.id === ASSET_1_ID) as Row;
  const poamItems = () => ensureTable("poam_items");
  const findingItem = () => poamItems().find((i) => i.scan_finding_id) as Row;

  async function finalizedWithFindings() {
    await scan("exposed");
    const draft = await createDraft();
    await claim(draft.base, 2);
    expect((await submit(draft.base)).status).toBe(200);
    expect((await approveCtrl(draft.base)).status).toBe(200);
    expect((await finalize(draft.base)).status).toBe(200);
    return draft;
  }

  describe("I2 block pages are not a real answer", () => {
    it("does not close a POA&M item when the re-scan only got a 403 page", async () => {
      await finalizedWithFindings();
      const item = findingItem();
      const scansBefore = ensureTable("asset_scans").length;
      setSite("blocked");
      const res = await request(app)
        .post(`${orgPath}/poam/${String(item.id)}/reverify`)
        .set(auth("lead-tok"));
      expect(res.status).toBe(200);
      expect(ensureTable("asset_scans").length).toBe(scansBefore + 1);
      expect(res.body).toMatchObject({ verified: false, inconclusive: true });
      expect(findingItem().status).toBe("open");
    });
  });

  describe("I3 a scan of a different host is not proof", () => {
    it("re-verify is inconclusive and runs no scan when the asset address changed", async () => {
      await finalizedWithFindings();
      const item = findingItem();
      asset().url = OTHER_URL;
      setSite("healthy");
      const scansBefore = ensureTable("asset_scans").length;
      const res = await request(app)
        .post(`${orgPath}/poam/${String(item.id)}/reverify`)
        .set(auth("lead-tok"));
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ verified: false, inconclusive: true, scan: null });
      expect(res.body.message).toMatch(/address/i);
      expect(ensureTable("asset_scans")).toHaveLength(scansBefore);
      expect(findingItem().status).toBe("open");
    });

    it("an old scan of another host does not count as passing after the asset URL changed", async () => {
      await scan("healthy");
      const draft = await createDraft();
      await claim(draft.base, 5);
      expect(controlRow(draft.id).flags_json).not.toContain("UNVERIFIED_CLAIM");
      asset().url = OTHER_URL;
      asset().hostname = "other.test";
      expect((await submit(draft.base)).status).toBe(200);
      expect(controlRow(draft.id).flags_json).toContain("UNVERIFIED_CLAIM");
      expect(Number(controlRow(draft.id).effective_maturity)).toBeLessThan(5);
    });

    it("a clean scan of another host does not resolve findings of the old host", async () => {
      await scan("expired");
      asset().url = OTHER_URL;
      asset().hostname = "other.test";
      await scan("healthy");
      const old = ensureTable("asset_scan_findings").filter((f) => f.finding_type === "TLS_EXPIRED");
      expect(old.length).toBeGreaterThan(0);
      expect(old.every((f) => f.status === "open")).toBe(true);
    });

    it("refuses to attach a scan of another host to an asset", async () => {
      const scanRow = {
        id: crypto.randomUUID(),
        organization_id: ORG_ID,
        asset_id: null,
        scan_profile: "passive_only",
        target_url: OTHER_URL,
        score: 90,
        observations_json: {},
        scanned_at: new Date().toISOString(),
      };
      ensureTable("asset_scans").push(scanRow);
      const res = await request(app)
        .post(`/api/v1/scanner/scans/${scanRow.id}/attach-asset`)
        .set(auth("lead-tok"))
        .send({ existing_asset_id: ASSET_1_ID });
      expect(res.status).toBe(422);
      expect(res.body.code).toBe("SCAN_TARGET_MISMATCH");
      expect(scanRow.asset_id).toBeNull();

      const same = { ...scanRow, id: crypto.randomUUID(), target_url: "https://PORTAL.acme.test:443/x" };
      ensureTable("asset_scans").push(same);
      const ok = await request(app)
        .post(`/api/v1/scanner/scans/${same.id}/attach-asset`)
        .set(auth("lead-tok"))
        .send({ existing_asset_id: ASSET_1_ID });
      expect(ok.status).toBe(201);
    });
  });

  describe("I9 a scan updates the drafts that contain the asset", () => {
    const snapshotRow = (assessmentId: string) =>
      ensureTable("assessment_asset_snapshots").find((s) => s.assessment_id === assessmentId) as Row;

    it("points the draft at the new scan and re-scores it without touching the saved answer", async () => {
      const draft = await createDraft();
      await claim(draft.base, 4);
      expect(snapshotRow(draft.id).latest_scan_id ?? null).toBeNull();

      const res = await scan("exposed");
      expect(snapshotRow(draft.id).latest_scan_id).toBe(res.body.scan.id);
      const row = controlRow(draft.id);
      expect(row.flags_json).toContain("EVIDENCE_CONFLICT");
      expect(row.claimed_maturity).toBe(4);
      expect(row.contributor_note ?? null).toBeNull();
    });

    it("leaves a submitted audit on the scan it was submitted with", async () => {
      const first = await scan("healthy");
      const draft = await createDraft();
      await claim(draft.base, 4);
      expect((await submit(draft.base)).status).toBe(200);
      await scan("exposed");
      expect(snapshotRow(draft.id).latest_scan_id).toBe(first.body.scan.id);
    });

    it("does not fail the scan when the hook fails, and says so in the log", async () => {
      const unregister = registerAssetScannedHook(() => {
        throw new Error("hook broke");
      });
      const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
      try {
        await scan("healthy");
        expect(log).toHaveBeenCalled();
      } finally {
        log.mockRestore();
        unregister();
      }
    });

    it("also updates drafts when a quick scan is attached to the asset", async () => {
      const draft = await createDraft();
      const scanRow = {
        id: crypto.randomUUID(),
        organization_id: ORG_ID,
        asset_id: null,
        scan_profile: "passive_only",
        target_url: HOST_URL,
        score: 90,
        observations_json: {},
        scanned_at: new Date().toISOString(),
      };
      ensureTable("asset_scans").push(scanRow);
      const res = await request(app)
        .post(`/api/v1/scanner/scans/${scanRow.id}/attach-asset`)
        .set(auth("lead-tok"))
        .send({ existing_asset_id: ASSET_1_ID });
      expect(res.status).toBe(201);
      expect(snapshotRow(draft.id).latest_scan_id).toBe(scanRow.id);
    });
  });

  describe("I5 a finalized audit's workspace matches its report", () => {
    it("shows the frozen findings and evidence, judged on the finalization date", async () => {
      await scan("exposed");
      const draft = await createDraft();
      await claim(draft.base, 2);
      const evidenceId = crypto.randomUUID();
      ensureTable("evidence_artifacts").push({
        id: evidenceId,
        organization_id: ORG_ID,
        title: "Port policy",
        doc_type: "policy",
        storage_path: "x",
        original_filename: "policy.pdf",
        mime_type: "application/pdf",
        size_bytes: 10,
        sha256_hash: "abc",
        evidence_date: "2026-01-05",
        expires_at: "2026-06-01",
        auditor_status: "pending",
        auditor_note: null,
        verified_by: null,
        verified_at: null,
        uploaded_by: CONTRIB_ID,
      });
      ensureTable("control_assessment_evidence").push({
        control_assessment_id: controlRow(draft.id).id,
        evidence_id: evidenceId,
        linked_by: LEAD_ID,
        linked_at: new Date().toISOString(),
      });
      expect((await submit(draft.base)).status).toBe(200);
      expect((await approveCtrl(draft.base)).status).toBe(200);
      expect((await finalize(draft.base)).status).toBe(200);

      const frozenCount = (await request(app).get(`${draft.base}/report`).set(auth("lead-tok"))).body
        .openFindings.length as number;
      expect(frozenCount).toBeGreaterThan(0);

      await scan("healthy");
      (ensureTable("evidence_artifacts")[0] as Row).auditor_status = "rejected";
      (ensureTable("assessments").find((a) => a.id === draft.id) as Row).finalized_at =
        "2026-02-01T00:00:00.000Z";

      const workspace = await request(app).get(draft.base).set(auth("lead-tok"));
      expect(workspace.status).toBe(200);
      const control = workspace.body.controls[0];
      expect(control.openScanFindings).toHaveLength(frozenCount);
      expect(control.linkedEvidence[0].auditor_status).toBe("pending");
      expect(control.linkedEvidence[0].is_expired).toBe(false);
    });

    it("still shows live findings while the audit is not final", async () => {
      await scan("exposed");
      const draft = await createDraft();
      await scan("healthy");
      const workspace = await request(app).get(draft.base).set(auth("lead-tok"));
      expect(workspace.body.controls[0].openScanFindings).toHaveLength(0);
    });
  });

  describe("I6 tracked items keep their record when they are closed", () => {
    const P2 = { start: "2026-04-01", end: "2026-06-30" };

    async function secondAudit() {
      const draft = await createDraft(P2);
      await claim(draft.base, 2);
      expect((await submit(draft.base)).status).toBe(200);
      expect((await approveCtrl(draft.base)).status).toBe(200);
      expect((await finalize(draft.base)).status).toBe(200);
      return draft;
    }
    const tracked = async (base: string) =>
      (await request(app).get(`${base}/report`).set(auth("lead-tok"))).body
        .trackedInEarlierAudits as Array<{ id: string; status: string }>;

    it("lists closed and accepted items of another audit", async () => {
      const first = await finalizedWithFindings();
      const second = await secondAudit();
      const earlier = poamItems().filter((i) => i.assessment_id === first.id);
      expect(poamItems().filter((i) => i.assessment_id === second.id)).toHaveLength(0);
      expect((await tracked(second.base)).map((i) => i.id).sort()).toEqual(earlier.map((i) => i.id).sort());

      earlier[0].status = "remediated";
      earlier[1].status = "accepted_risk";
      const after = await tracked(second.base);
      expect(after.map((i) => i.status).sort()).toEqual(["accepted_risk", "remediated"]);
    });

    it("leaves out gaps this audit has its own item for", async () => {
      const first = await finalizedWithFindings();
      for (const item of poamItems().filter((i) => i.assessment_id === first.id)) item.status = "remediated";
      const second = await secondAudit();
      expect(poamItems().filter((i) => i.assessment_id === second.id).length).toBeGreaterThan(0);
      expect(await tracked(second.base)).toEqual([]);
    });

    it("shows one item per gap, preferring an active one, then the newest", async () => {
      const first = await finalizedWithFindings();
      const second = await secondAudit();
      const older = poamItems().find((i) => i.assessment_id === first.id && i.control_assessment_id) as Row;
      older.status = "remediated";
      const active = { ...older, id: crypto.randomUUID(), status: "open", created_at: "2026-02-01T00:00:00.000Z" };
      const newerClosed = { ...older, id: crypto.randomUUID(), status: "remediated", created_at: "2026-03-01T00:00:00.000Z" };
      poamItems().push(active, newerClosed);
      const ids = (await tracked(second.base)).map((i) => i.id);
      expect(ids).toContain(active.id);
      expect(ids).not.toContain(newerClosed.id);
      expect(ids).not.toContain(older.id);
    });
  });

  describe("I7 a retired asset no longer blocks submitting", () => {
    it("drops the retired asset on submit and records which one", async () => {
      const draft = await createDraft();
      await claim(draft.base, 2);
      asset().status = "retired";
      const res = await submit(draft.base);
      expect(res.status).toBe(200);
      expect(res.body.dropped_assets).toEqual([{ id: ASSET_1_ID, name: "Customer Portal" }]);
      expect(
        ensureTable("assessment_asset_snapshots").filter((s) => s.assessment_id === draft.id)
      ).toHaveLength(0);
      const entry = ensureTable("audit_logs").find((r) => r.action === "ASSESSMENT_SUBMITTED");
      expect(entry?.after_json).toMatchObject({
        dropped_retired_assets: [{ id: ASSET_1_ID, name: "Customer Portal" }],
      });
    });

    it("keeps active assets and reports nothing dropped when none were retired", async () => {
      const draft = await createDraft();
      await claim(draft.base, 2);
      const res = await submit(draft.base);
      expect(res.body.dropped_assets).toEqual([]);
      expect(
        ensureTable("assessment_asset_snapshots").filter((s) => s.assessment_id === draft.id)
      ).toHaveLength(1);
    });
  });

  describe("I8 a draft that could not be cleaned up is logged", () => {
    it("logs the assessment id when creation fails and the draft cannot be removed", async () => {
      store.failInsertTables.add("control_assessments");
      store.failDeleteTables.add("assessments");
      const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
      try {
        const res = await request(app)
          .post(`${orgPath}/assessments`)
          .set(auth("lead-tok"))
          .send({
            title: "Q1",
            framework_code: "nist_csf_2",
            period_start: P1.start,
            period_end: P1.end,
            target_maturity_default: 3.0,
          });
        expect(res.status).toBe(500);
        const draftId = ensureTable("assessments")[0]?.id;
        expect(draftId).toBeTruthy();
        expect(log.mock.calls.some((c) => c.includes(draftId))).toBe(true);
      } finally {
        log.mockRestore();
      }
    });
  });

  describe("I10 nobody signs off their own work", () => {
    const evidenceRow = (uploadedBy: string) => ({
      id: crypto.randomUUID(),
      organization_id: ORG_ID,
      title: "Policy",
      doc_type: "policy",
      storage_path: "x",
      original_filename: "policy.pdf",
      mime_type: "application/pdf",
      size_bytes: 10,
      sha256_hash: "abc",
      evidence_date: "2026-01-05",
      expires_at: "2027-06-01",
      auditor_status: "pending",
      uploaded_by: uploadedBy,
    });

    it("blocks an auditor from verifying or rejecting evidence they uploaded", async () => {
      const own = evidenceRow(AUDITOR_ID);
      const foreign = evidenceRow(CONTRIB_ID);
      ensureTable("evidence_artifacts").push(own, foreign);
      for (const auditor_status of ["verified", "rejected"]) {
        const res = await request(app)
          .patch(`${orgPath}/evidence/${own.id}/verify`)
          .set(auth("auditor-tok"))
          .send({ auditor_status, auditor_note: "checked" });
        expect(res.status).toBe(403);
        expect(res.body.code).toBe("SEPARATION_OF_DUTIES_VIOLATION");
      }
      expect(own.auditor_status).toBe("pending");
      const ok = await request(app)
        .patch(`${orgPath}/evidence/${foreign.id}/verify`)
        .set(auth("auditor-tok"))
        .send({ auditor_status: "verified" });
      expect(ok.status).toBe(200);
    });

    it("blocks an auditor from signing off a POA&M item they own, but a clean re-scan may close it", async () => {
      await finalizedWithFindings();
      const item = findingItem();
      const assign = await request(app)
        .patch(`${orgPath}/poam/${String(item.id)}`)
        .set(auth("lead-tok"))
        .send({ owner_user_id: AUDITOR_ID, status: "pending_reverify" });
      expect(assign.status).toBe(200);

      const signOff = await request(app)
        .patch(`${orgPath}/poam/${String(item.id)}`)
        .set(auth("auditor-tok"))
        .send({ status: "remediated", resolution_note: "Closed after manual check of the firewall." });
      expect(signOff.status).toBe(403);
      expect(signOff.body.code).toBe("SEPARATION_OF_DUTIES_VIOLATION");
      expect(findingItem().status).toBe("pending_reverify");

      setSite("healthy");
      const rescan = await request(app)
        .post(`${orgPath}/poam/${String(item.id)}/reverify`)
        .set(auth("auditor-tok"));
      expect(rescan.status).toBe(200);
      expect(rescan.body.verified).toBe(true);
    });

    it("lets another auditor sign off the item", async () => {
      await finalizedWithFindings();
      const item = findingItem();
      await request(app)
        .patch(`${orgPath}/poam/${String(item.id)}`)
        .set(auth("lead-tok"))
        .send({ owner_user_id: LEAD_ID, status: "pending_reverify" });
      const signOff = await request(app)
        .patch(`${orgPath}/poam/${String(item.id)}`)
        .set(auth("auditor-tok"))
        .send({ status: "remediated", resolution_note: "Closed after manual check of the firewall." });
      expect(signOff.status).toBe(200);
    });
  });

  describe("I11 re-scan and verify is limited like any other scan", () => {
    it("runs the scan limiter after the membership check", async () => {
      await finalizedWithFindings();
      const item = findingItem();
      const path = `${orgPath}/poam/${String(item.id)}/reverify`;
      store.scanLimiterHits.length = 0;

      const outsider = await request(app).post(path).set(auth("outsider-tok"));
      expect(outsider.status).toBe(403);
      expect(store.scanLimiterHits).toEqual([]);

      setSite("exposed");
      const member = await request(app).post(path).set(auth("lead-tok"));
      expect(member.status).toBe(200);
      expect(store.scanLimiterHits).toEqual([path]);
    });
  });

  describe("I1 the quick-scan limit counts only members of the organization", () => {
    it("runs the scan limiter after the member check, using the organization from the body", async () => {
      setSite("healthy");
      const body = { url: HOST_URL, organization_id: ORG_ID };
      const outsider = await request(app).post("/api/v1/scanner/quick-scan").set(auth("outsider-tok")).send(body);
      expect(outsider.status).toBe(403);
      expect(store.scanLimiterHits).toEqual([]);

      const member = await request(app).post("/api/v1/scanner/quick-scan").set(auth("contrib-tok")).send(body);
      expect(member.status).toBe(201);
      expect(store.scanLimiterHits).toEqual(["/api/v1/scanner/quick-scan"]);
    });
  });

  describe("Minor 4 a scan without its findings is not kept", () => {
    it("removes the scan row when its findings cannot be saved", async () => {
      store.failInsertTables.add("asset_scan_findings");
      setSite("exposed");
      const res = await request(app).post(scanPath).set(auth("lead-tok"));
      expect(res.status).toBe(500);
      expect(ensureTable("asset_scans")).toHaveLength(0);
    });
  });

  describe("Minor 5 the latest scan is found for every asset", () => {
    it("lists the latest scan of an asset scanned long ago behind many newer scans of another", async () => {
      const second = crypto.randomUUID();
      ensureTable("organization_assets").push({ ...asset(), id: second, name: "Docs", url: "https://docs.acme.test/" });
      const oldScan = crypto.randomUUID();
      ensureTable("asset_scans").push({
        id: oldScan,
        organization_id: ORG_ID,
        asset_id: ASSET_1_ID,
        target_url: HOST_URL,
        scanned_at: "2025-01-01T00:00:00.000Z",
      });
      for (let i = 0; i < 8; i++) {
        ensureTable("asset_scans").push({
          id: crypto.randomUUID(),
          organization_id: ORG_ID,
          asset_id: second,
          target_url: "https://docs.acme.test/",
          scanned_at: `2026-02-0${i + 1}T00:00:00.000Z`,
        });
      }
      const res = await request(app).get(`${orgPath}/assets`).set(auth("lead-tok"));
      expect(res.status).toBe(200);
      const portal = res.body.assets.find((a: { id: string }) => a.id === ASSET_1_ID);
      expect(portal.latest_scan?.id).toBe(oldScan);

      const draft = await createDraft();
      expect(ensureTable("assessment_asset_snapshots").find((s) => s.assessment_id === draft.id && s.source_asset_id === ASSET_1_ID)?.latest_scan_id).toBe(oldScan);
    });
  });

  describe("I4 a finding that comes back during review", () => {
    it("is kept in the final audit when the snapshot scan had it", async () => {
      await scan("exposed");
      const draft = await createDraft();
      await claim(draft.base, 4);
      expect((await submit(draft.base)).status).toBe(200);
      expect(controlRow(draft.id).flags_json).toContain("EVIDENCE_CONFLICT");
      await scan("healthy");
      await scan("exposed");
      const res = await finalize(draft.base);
      expect(res.status).toBe(409);
      expect(res.body.code).toBe("UNRESOLVED_EVIDENCE_CONFLICTS");
    });

    it("leaves out finding types that are new since the snapshot", async () => {
      await scan("healthy");
      const draft = await createDraft();
      await claim(draft.base, 4);
      expect((await submit(draft.base)).status).toBe(200);
      await scan("exposed");
      expect((await approveCtrl(draft.base)).status).toBe(200);
      const res = await finalize(draft.base);
      expect(res.status).toBe(200);
    });
  });
});
