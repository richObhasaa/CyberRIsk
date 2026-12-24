import crypto from "crypto";
import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { errorHandler } from "../../src/middleware/errorHandler";
import {
  computeSha256,
  detectVerifiedFileType,
} from "../../src/modules/evidence/magicBytes";
import { evidenceRouter } from "../../src/modules/evidence/evidence.routes";
import { registerEvidenceVerifiedHook } from "../../src/modules/evidence/evidence.service";

type Row = Record<string, unknown>;

interface Filter {
  type: "eq" | "in";
  col: string;
  val: unknown;
}

const store = vi.hoisted(() => ({
  tables: {
    organization_members: [] as Row[],
    evidence_artifacts: [] as Row[],
    control_assessment_evidence: [] as Row[],
    control_assessments: [] as Row[],
    assessments: [] as Row[],
    audit_logs: [] as Row[],
  } as Record<string, Row[]>,
  usersByToken: new Map<string, { id: string; email: string }>(),
  storageObjects: new Map<string, { content: Buffer; contentType?: string }>(),
  nextInsertError: null as { message: string } | null,
}));

const storageUploadMock = vi.hoisted(() =>
  vi.fn(
    async (
      storagePath: string,
      content: Buffer,
      opts?: { contentType?: string; upsert?: boolean }
    ) => {
      store.storageObjects.set(storagePath, {
        content: Buffer.from(content),
        contentType: opts?.contentType,
      });
      return { data: { path: storagePath }, error: null };
    }
  )
);

const storageRemoveMock = vi.hoisted(() =>
  vi.fn(async (paths: string[]) => {
    for (const p of paths) {
      store.storageObjects.delete(p);
    }
    return { data: paths.map((name) => ({ name })), error: null };
  })
);

const storageCreateSignedUrlMock = vi.hoisted(() =>
  vi.fn(async (storagePath: string, expiresIn: number) => ({
    data: {
      signedUrl: `https://signed.example.test/${storagePath}?expiresIn=${expiresIn}`,
    },
    error: null,
  }))
);

function resetStore() {
  store.tables.organization_members = [];
  store.tables.evidence_artifacts = [];
  store.tables.control_assessment_evidence = [];
  store.tables.control_assessments = [];
  store.tables.assessments = [];
  store.tables.audit_logs = [];
  store.usersByToken.clear();
  store.storageObjects.clear();
  store.nextInsertError = null;
  storageUploadMock.mockClear();
  storageRemoveMock.mockClear();
  storageCreateSignedUrlMock.mockClear();
}

function matchesFilters(row: Row, filters: Filter[]): boolean {
  return filters.every((f) => {
    if (f.type === "eq") return row[f.col] === f.val;
    if (f.type === "in") return Array.isArray(f.val) && f.val.includes(row[f.col]);
    return false;
  });
}

function createQueryBuilder(table: string) {
  let operation: "select" | "insert" | "update" | "delete" = "select";
  let payload: Row | Row[] | null = null;
  let orderBy: { col: string; ascending: boolean } | null = null;
  let cardinality: "many" | "single" | "maybeSingle" = "many";
  const filters: Filter[] = [];

  const getRows = () => {
    if (!store.tables[table]) store.tables[table] = [];
    return store.tables[table];
  };

  const execute = async () => {
    const rows = getRows();

    if (operation === "insert") {
      if (store.nextInsertError && table === "evidence_artifacts") {
        const err = store.nextInsertError;
        store.nextInsertError = null;
        return { data: null, error: err };
      }
      const items = Array.isArray(payload) ? payload : [payload!];
      const inserted = items.map((item) => {
        const row: Row = {
          id: item.id ?? crypto.randomUUID(),
          created_at: item.created_at ?? new Date().toISOString(),
          auditor_note: null,
          verified_by: null,
          verified_at: null,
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

    if (operation === "update") {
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
        upload: storageUploadMock,
        remove: storageRemoveMock,
        createSignedUrl: storageCreateSignedUrlMock,
      })),
    },
  },
}));

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const ADMIN_ID = "22222222-2222-4222-8222-222222222222";
const LEAD_ID = "33333333-3333-4333-8333-333333333333";
const CONTRIBUTOR_ID = "44444444-4444-4444-8444-444444444444";
const AUDITOR_ID = "55555555-5555-4555-8555-555555555555";

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/v1/orgs/:orgId/evidence", evidenceRouter);
  app.use(errorHandler);
  return app;
}

describe("magicBytes detection", () => {
  it("accepts valid PDF, PNG, JPEG, DOCX, and plain text buffers", () => {
    expect(detectVerifiedFileType(Buffer.from("%PDF-1.7\ncontent"))).toEqual({
      ext: "pdf",
      mime: "application/pdf",
    });
    expect(
      detectVerifiedFileType(
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00])
      )
    ).toEqual({ ext: "png", mime: "image/png" });
    expect(
      detectVerifiedFileType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]))
    ).toEqual({ ext: "jpg", mime: "image/jpeg" });

    const docxBuf = Buffer.concat([
      Buffer.from([0x50, 0x4b, 0x03, 0x04]),
      Buffer.from("[Content_Types].xml word/document.xml"),
    ]);
    expect(detectVerifiedFileType(docxBuf)).toEqual({
      ext: "docx",
      mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });

    expect(detectVerifiedFileType(Buffer.from("control,status\nMFA,pass\n"))).toEqual({
      ext: "txt",
      mime: "text/plain",
    });
  });

  it("rejects empty, PE (MZ), ELF, plain ZIP, null-byte binary, invalid UTF-8, and HTML/script payloads", () => {
    expect(detectVerifiedFileType(Buffer.alloc(0))).toBeNull();
    expect(detectVerifiedFileType(Buffer.from("MZ\x90\x00PE-exe"))).toBeNull();
    expect(
      detectVerifiedFileType(Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x02]))
    ).toBeNull();
    expect(
      detectVerifiedFileType(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]))
    ).toBeNull();
    expect(detectVerifiedFileType(Buffer.from("abc\x00def"))).toBeNull();
    expect(detectVerifiedFileType(Buffer.from([0xff, 0xfe, 0xfd]))).toBeNull();
    expect(
      detectVerifiedFileType(Buffer.from("<script>alert(1)</script>"))
    ).toBeNull();
    expect(
      detectVerifiedFileType(Buffer.from("<!doctype html><html></html>"))
    ).toBeNull();
    expect(detectVerifiedFileType(Buffer.from("<html><body>hi</body></html>"))).toBeNull();
  });

  it("computes exact SHA-256 hex digest", () => {
    const sample = Buffer.from("%PDF-1.7\nhello");
    expect(computeSha256(sample)).toBe(
      crypto.createHash("sha256").update(sample).digest("hex")
    );
  });
});

describe("Evidence Vault routes", () => {
  const app = buildApp();

  beforeEach(() => {
    resetStore();
    store.usersByToken.set("tok-admin", { id: ADMIN_ID, email: "admin@test.io" });
    store.usersByToken.set("tok-lead", { id: LEAD_ID, email: "lead@test.io" });
    store.usersByToken.set("tok-contrib", {
      id: CONTRIBUTOR_ID,
      email: "contrib@test.io",
    });
    store.usersByToken.set("tok-auditor", {
      id: AUDITOR_ID,
      email: "auditor@test.io",
    });
    store.tables.organization_members.push(
      { organization_id: ORG_ID, user_id: ADMIN_ID, role: "org_admin" },
      { organization_id: ORG_ID, user_id: LEAD_ID, role: "security_lead" },
      { organization_id: ORG_ID, user_id: CONTRIBUTOR_ID, role: "contributor" },
      { organization_id: ORG_ID, user_id: AUDITOR_ID, role: "auditor" }
    );
  });

  it("Review Focus #1: rejects spoofed policy.pdf containing MZ executable or <script> with 422 INVALID_FILE_SIGNATURE and never calls storage.upload", async () => {
    const mzRes = await request(app)
      .post(`/api/v1/orgs/${ORG_ID}/evidence`)
      .set("Authorization", "Bearer tok-contrib")
      .field("title", "Spoofed PE Policy")
      .field("doc_type", "policy")
      .field("evidence_date", "2026-01-15")
      .attach("file", Buffer.from("MZ\x90\x00not-a-pdf"), {
        filename: "policy.pdf",
        contentType: "application/pdf",
      });

    expect(mzRes.status).toBe(422);
    expect(mzRes.body.code).toBe("INVALID_FILE_SIGNATURE");
    expect(storageUploadMock).not.toHaveBeenCalled();

    const xssRes = await request(app)
      .post(`/api/v1/orgs/${ORG_ID}/evidence`)
      .set("Authorization", "Bearer tok-contrib")
      .field("title", "Spoofed Script Policy")
      .field("doc_type", "policy")
      .field("evidence_date", "2026-01-15")
      .attach("file", Buffer.from("<script>alert(1)</script>"), {
        filename: "policy.pdf",
        contentType: "application/pdf",
      });

    expect(xssRes.status).toBe(422);
    expect(xssRes.body.code).toBe("INVALID_FILE_SIGNATURE");
    expect(storageUploadMock).not.toHaveBeenCalled();
  });

  it("uploads valid %PDF-1.7 buffer (201), stores sha256_hash, defaults expires_at to evidence_date + 365 days, and uploads to org/<orgId>/evidence/<id>.pdf", async () => {
    const pdfBuf = Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n");
    const expectedHash = crypto.createHash("sha256").update(pdfBuf).digest("hex");

    const res = await request(app)
      .post(`/api/v1/orgs/${ORG_ID}/evidence`)
      .set("Authorization", "Bearer tok-contrib")
      .field("title", "Access Control Policy 2026")
      .field("doc_type", "policy")
      .field("evidence_date", "2026-01-10")
      .attach("file", pdfBuf, {
        filename: "access-policy.pdf",
        contentType: "application/octet-stream",
      });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    const evidence = res.body.evidence;
    expect(evidence.sha256_hash).toBe(expectedHash);
    expect(evidence.expires_at).toBe("2027-01-10");
    expect(evidence.mime_type).toBe("application/pdf");
    expect(evidence.auditor_status).toBe("pending");
    expect(evidence.storage_path).toBe(`org/${ORG_ID}/evidence/${evidence.id}.pdf`);

    expect(storageUploadMock).toHaveBeenCalledTimes(1);
    expect(storageUploadMock).toHaveBeenCalledWith(
      `org/${ORG_ID}/evidence/${evidence.id}.pdf`,
      expect.any(Buffer),
      { contentType: "application/pdf", upsert: false }
    );
    expect(store.tables.audit_logs).toHaveLength(1);
    expect(store.tables.audit_logs[0].action).toBe("EVIDENCE_UPLOADED");
  });

  it("rolls back uploaded storage object if DB insert fails", async () => {
    store.nextInsertError = { message: "db insert boom" };
    const res = await request(app)
      .post(`/api/v1/orgs/${ORG_ID}/evidence`)
      .set("Authorization", "Bearer tok-admin")
      .field("title", "Rollback Test")
      .field("doc_type", "policy")
      .field("evidence_date", "2026-01-10")
      .attach("file", Buffer.from("%PDF-1.7\nrollback"), "rollback.pdf");

    expect(res.status).toBe(500);
    expect(storageUploadMock).toHaveBeenCalledTimes(1);
    expect(storageRemoveMock).toHaveBeenCalledTimes(1);
    expect(store.storageObjects.size).toBe(0);
  });

  it("returns 413 FILE_TOO_LARGE when file exceeds 10 MB", async () => {
    const oversized = Buffer.alloc(10 * 1024 * 1024 + 1, 0x41);
    const res = await request(app)
      .post(`/api/v1/orgs/${ORG_ID}/evidence`)
      .set("Authorization", "Bearer tok-admin")
      .field("title", "Too Big File")
      .field("doc_type", "log")
      .field("evidence_date", "2026-01-10")
      .attach("file", oversized, "big.txt");

    expect(res.status).toBe(413);
    expect(res.body.code).toBe("FILE_TOO_LARGE");
    expect(storageUploadMock).not.toHaveBeenCalled();
  });

  it("enriches GET / with linked_control_count and is_expired", async () => {
    const expiredId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const freshId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    store.tables.evidence_artifacts.push(
      {
        id: expiredId,
        organization_id: ORG_ID,
        title: "Old Evidence",
        doc_type: "log",
        storage_path: `org/${ORG_ID}/evidence/${expiredId}.txt`,
        original_filename: "old.txt",
        mime_type: "text/plain",
        size_bytes: 12,
        sha256_hash: "abc",
        evidence_date: "2020-01-01",
        expires_at: "2021-01-01",
        auditor_status: "verified",
        uploaded_by: ADMIN_ID,
        created_at: "2025-01-01T00:00:00.000Z",
      },
      {
        id: freshId,
        organization_id: ORG_ID,
        title: "Current Evidence",
        doc_type: "policy",
        storage_path: `org/${ORG_ID}/evidence/${freshId}.pdf`,
        original_filename: "current.pdf",
        mime_type: "application/pdf",
        size_bytes: 20,
        sha256_hash: "def",
        evidence_date: "2026-01-01",
        expires_at: "2099-01-01",
        auditor_status: "pending",
        uploaded_by: ADMIN_ID,
        created_at: "2026-02-01T00:00:00.000Z",
      }
    );
    store.tables.control_assessment_evidence.push(
      { evidence_id: freshId, control_assessment_id: "ca-1" },
      { evidence_id: freshId, control_assessment_id: "ca-2" }
    );

    const res = await request(app)
      .get(`/api/v1/orgs/${ORG_ID}/evidence`)
      .set("Authorization", "Bearer tok-auditor");

    expect(res.status).toBe(200);
    expect(res.body.evidence).toHaveLength(2);
    expect(res.body.evidence[0].id).toBe(freshId);
    expect(res.body.evidence[0].linked_control_count).toBe(2);
    expect(res.body.evidence[0].is_expired).toBe(false);
    expect(res.body.evidence[1].id).toBe(expiredId);
    expect(res.body.evidence[1].linked_control_count).toBe(0);
    expect(res.body.evidence[1].is_expired).toBe(true);
  });

  it("PATCH /:evidenceId/verify enforces auditor-only RBAC, rejection note validation, audit log, and post-verify hook", async () => {
    const evidenceId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    store.tables.evidence_artifacts.push({
      id: evidenceId,
      organization_id: ORG_ID,
      title: "MFA Export",
      doc_type: "config_export",
      storage_path: `org/${ORG_ID}/evidence/${evidenceId}.txt`,
      original_filename: "mfa.txt",
      mime_type: "text/plain",
      size_bytes: 50,
      sha256_hash: "1234",
      evidence_date: "2026-02-01",
      expires_at: "2027-02-01",
      auditor_status: "pending",
      auditor_note: null,
      verified_by: null,
      verified_at: null,
      uploaded_by: CONTRIBUTOR_ID,
      created_at: "2026-02-01T00:00:00.000Z",
    });

    const contribRes = await request(app)
      .patch(`/api/v1/orgs/${ORG_ID}/evidence/${evidenceId}/verify`)
      .set("Authorization", "Bearer tok-contrib")
      .send({ auditor_status: "verified" });
    expect(contribRes.status).toBe(403);

    const rejectMissingNote = await request(app)
      .patch(`/api/v1/orgs/${ORG_ID}/evidence/${evidenceId}/verify`)
      .set("Authorization", "Bearer tok-auditor")
      .send({ auditor_status: "rejected", auditor_note: "no" });
    expect(rejectMissingNote.status).toBe(422);
    expect(rejectMissingNote.body.code).toBe("VALIDATION_ERROR");

    const hookSpy = vi.fn();
    const unsubscribe = registerEvidenceVerifiedHook(hookSpy);
    try {
      const verifyRes = await request(app)
        .patch(`/api/v1/orgs/${ORG_ID}/evidence/${evidenceId}/verify`)
        .set("Authorization", "Bearer tok-auditor")
        .send({ auditor_status: "verified", auditor_note: "Looks valid" });

      expect(verifyRes.status).toBe(200);
      expect(verifyRes.body.evidence.auditor_status).toBe("verified");
      expect(verifyRes.body.evidence.verified_by).toBe(AUDITOR_ID);
      expect(verifyRes.body.evidence.verified_at).toBeTruthy();

      expect(store.tables.audit_logs).toHaveLength(1);
      expect(store.tables.audit_logs[0].action).toBe("EVIDENCE_VERIFIED");
      expect(hookSpy).toHaveBeenCalledWith({
        organizationId: ORG_ID,
        evidenceId,
        auditorStatus: "verified",
        verifiedBy: AUDITOR_ID,
      });
    } finally {
      unsubscribe();
    }
  });

  it("Review Focus #5: DELETE /:evidenceId blocks deletion with 409 EVIDENCE_LOCKED when linked to finalized assessment, and deletes unfinalized evidence cleanly", async () => {
    const lockedId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const draftId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
    const finalizedAssessmentId = "f1111111-1111-4111-8111-111111111111";
    const draftAssessmentId = "f2222222-2222-4222-8222-222222222222";
    const lockedCaId = "c1111111-1111-4111-8111-111111111111";
    const draftCaId = "c2222222-2222-4222-8222-222222222222";

    store.tables.assessments.push(
      { id: finalizedAssessmentId, organization_id: ORG_ID, status: "finalized" },
      { id: draftAssessmentId, organization_id: ORG_ID, status: "draft" }
    );
    store.tables.control_assessments.push(
      { id: lockedCaId, organization_id: ORG_ID, assessment_id: finalizedAssessmentId },
      { id: draftCaId, organization_id: ORG_ID, assessment_id: draftAssessmentId }
    );
    store.tables.evidence_artifacts.push(
      {
        id: lockedId,
        organization_id: ORG_ID,
        title: "Locked Evidence",
        doc_type: "policy",
        storage_path: `org/${ORG_ID}/evidence/${lockedId}.pdf`,
        original_filename: "locked.pdf",
        mime_type: "application/pdf",
        size_bytes: 100,
        sha256_hash: "aaa",
        evidence_date: "2026-01-01",
        expires_at: "2027-01-01",
        auditor_status: "verified",
        uploaded_by: LEAD_ID,
        created_at: "2026-01-01T00:00:00.000Z",
      },
      {
        id: draftId,
        organization_id: ORG_ID,
        title: "Draft Evidence",
        doc_type: "log",
        storage_path: `org/${ORG_ID}/evidence/${draftId}.txt`,
        original_filename: "draft.txt",
        mime_type: "text/plain",
        size_bytes: 40,
        sha256_hash: "bbb",
        evidence_date: "2026-01-01",
        expires_at: "2027-01-01",
        auditor_status: "pending",
        uploaded_by: LEAD_ID,
        created_at: "2026-01-02T00:00:00.000Z",
      }
    );
    store.tables.control_assessment_evidence.push(
      { evidence_id: lockedId, control_assessment_id: lockedCaId },
      { evidence_id: draftId, control_assessment_id: draftCaId }
    );
    store.storageObjects.set(`org/${ORG_ID}/evidence/${lockedId}.pdf`, {
      content: Buffer.from("%PDF-1.7\nlocked"),
    });
    store.storageObjects.set(`org/${ORG_ID}/evidence/${draftId}.txt`, {
      content: Buffer.from("draft log"),
    });

    const lockedRes = await request(app)
      .delete(`/api/v1/orgs/${ORG_ID}/evidence/${lockedId}`)
      .set("Authorization", "Bearer tok-admin");

    expect(lockedRes.status).toBe(409);
    expect(lockedRes.body.code).toBe("EVIDENCE_LOCKED");
    expect(
      store.tables.evidence_artifacts.some((row) => row.id === lockedId)
    ).toBe(true);
    expect(
      store.storageObjects.has(`org/${ORG_ID}/evidence/${lockedId}.pdf`)
    ).toBe(true);
    expect(storageRemoveMock).not.toHaveBeenCalled();

    const draftRes = await request(app)
      .delete(`/api/v1/orgs/${ORG_ID}/evidence/${draftId}`)
      .set("Authorization", "Bearer tok-lead");

    expect(draftRes.status).toBe(200);
    expect(draftRes.body.success).toBe(true);
    expect(
      store.tables.evidence_artifacts.some((row) => row.id === draftId)
    ).toBe(false);
    expect(
      store.tables.control_assessment_evidence.some(
        (row) => row.evidence_id === draftId
      )
    ).toBe(false);
    expect(
      store.storageObjects.has(`org/${ORG_ID}/evidence/${draftId}.txt`)
    ).toBe(false);
    expect(storageRemoveMock).toHaveBeenCalledWith([
      `org/${ORG_ID}/evidence/${draftId}.txt`,
    ]);
    expect(store.tables.audit_logs).toHaveLength(1);
    expect(store.tables.audit_logs[0].action).toBe("EVIDENCE_DELETED");
  });

  it("GET /:evidenceId/download returns a 300-second signed URL", async () => {
    const evidenceId = "99999999-9999-4999-8999-999999999999";
    const storagePath = `org/${ORG_ID}/evidence/${evidenceId}.pdf`;
    store.tables.evidence_artifacts.push({
      id: evidenceId,
      organization_id: ORG_ID,
      title: "Signed URL Policy",
      doc_type: "policy",
      storage_path: storagePath,
      original_filename: "signed-policy.pdf",
      mime_type: "application/pdf",
      size_bytes: 120,
      sha256_hash: "zzz",
      evidence_date: "2026-01-01",
      expires_at: "2027-01-01",
      auditor_status: "verified",
      uploaded_by: ADMIN_ID,
      created_at: "2026-01-01T00:00:00.000Z",
    });

    const res = await request(app)
      .get(`/api/v1/orgs/${ORG_ID}/evidence/${evidenceId}/download`)
      .set("Authorization", "Bearer tok-contrib");

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.expiresInSeconds).toBe(300);
    expect(res.body.filename).toBe("signed-policy.pdf");
    expect(res.body.downloadUrl).toContain(storagePath);
    expect(storageCreateSignedUrlMock).toHaveBeenCalledWith(storagePath, 300);
  });
});
