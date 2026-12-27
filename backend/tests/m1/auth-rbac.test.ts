import cookieParser from "cookie-parser";
import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  from: vi.fn(),
  signUp: vi.fn(),
  signInWithPassword: vi.fn(),
  refreshSession: vi.fn(),
  createSupabaseUserClient: vi.fn(),
}));

vi.mock("../../src/db/supabase", () => ({
  supabaseAdmin: {
    auth: { getUser: mocks.getUser },
    from: mocks.from,
  },
  createSupabaseUserClient: mocks.createSupabaseUserClient,
}));

import { errorHandler } from "../../src/middleware/errorHandler";
import { requireAuth } from "../../src/middleware/requireAuth";
import { requireOrgRole } from "../../src/middleware/requireOrgRole";
import { writeAuditLog } from "../../src/modules/audit-log/auditLog.service";
import authRouter from "../../src/modules/auth/auth.routes";
import frameworkRouter from "../../src/modules/frameworks/framework.routes";
import healthRouter from "../../src/routes/health";

const ORG_A_ID = "11111111-1111-4111-8111-111111111111";
const ORG_B_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "33333333-3333-4333-8333-333333333333";

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());

  app.use("/health", healthRouter);
  app.use("/auth", authRouter);
  app.use("/frameworks", frameworkRouter);

  app.get(
    "/orgs/:orgId/secret",
    requireAuth,
    requireOrgRole(["org_admin", "security_lead"]),
    (req, res) => {
      res.status(200).json({
        success: true,
        user: req.user,
        orgMembership: req.orgMembership,
      });
    }
  );

  app.use(errorHandler);
  return app;
}

function getSetCookies(res: request.Response): string[] {
  const header = res.headers["set-cookie"];
  if (!header) return [];
  return Array.isArray(header) ? header : [header];
}

function findCookie(cookies: string[], name: string): string | undefined {
  return cookies.find((c) => c.startsWith(`${name}=`));
}

describe("M1 Task 3 — Auth, RBAC, Audit Log & Frameworks", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createSupabaseUserClient.mockReturnValue({
      auth: {
        signUp: mocks.signUp,
        signInWithPassword: mocks.signInWithPassword,
        refreshSession: mocks.refreshSession,
      },
    });
  });

  describe("auth routes & cookies", () => {
    it("POST /auth/login sets HttpOnly SameSite=Lax cookies and omits raw tokens from JSON body", async () => {
      mocks.signInWithPassword.mockResolvedValue({
        data: {
          user: { id: USER_ID, email: "lead@assetra.test" },
          session: {
            access_token: "access-jwt-secret",
            refresh_token: "refresh-jwt-secret",
          },
        },
        error: null,
      });

      const app = buildApp();
      const res = await request(app)
        .post("/auth/login")
        .send({ email: "lead@assetra.test", password: "password123" });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        success: true,
        user: { id: USER_ID, email: "lead@assetra.test" },
      });
      const rawBody = JSON.stringify(res.body);
      expect(rawBody).not.toContain("access-jwt-secret");
      expect(rawBody).not.toContain("refresh-jwt-secret");

      const cookies = getSetCookies(res);
      const accessCookie = findCookie(cookies, "assetra_access");
      const refreshCookie = findCookie(cookies, "assetra_refresh");

      expect(accessCookie).toContain("assetra_access=access-jwt-secret");
      expect(accessCookie).toMatch(/HttpOnly/i);
      expect(accessCookie).toMatch(/SameSite=Lax/i);
      expect(accessCookie).toMatch(/Path=\//i);

      expect(refreshCookie).toContain("assetra_refresh=refresh-jwt-secret");
      expect(refreshCookie).toMatch(/HttpOnly/i);
      expect(refreshCookie).toMatch(/SameSite=Lax/i);
      expect(refreshCookie).toMatch(/Path=\//i);
    });

    it("POST /auth/register handles email confirmation and immediate session", async () => {
      mocks.signUp.mockResolvedValueOnce({
        data: {
          user: { id: USER_ID, email: "new@assetra.test" },
          session: null,
        },
        error: null,
      });

      const app = buildApp();
      const resPending = await request(app).post("/auth/register").send({
        email: "new@assetra.test",
        password: "strongpassword1",
        full_name: "New User",
      });

      expect(resPending.status).toBe(201);
      expect(resPending.body).toEqual({
        success: true,
        user: { id: USER_ID, email: "new@assetra.test" },
        needsEmailConfirmation: true,
      });
      expect(getSetCookies(resPending)).toHaveLength(0);

      mocks.signUp.mockResolvedValueOnce({
        data: {
          user: { id: USER_ID, email: "dev@assetra.test" },
          session: {
            access_token: "dev-access",
            refresh_token: "dev-refresh",
          },
        },
        error: null,
      });

      const resImmediate = await request(app).post("/auth/register").send({
        email: "dev@assetra.test",
        password: "strongpassword1",
      });

      expect(resImmediate.status).toBe(201);
      expect(resImmediate.body.needsEmailConfirmation).toBe(false);
      expect(findCookie(getSetCookies(resImmediate), "assetra_access")).toContain(
        "dev-access"
      );
      expect(findCookie(getSetCookies(resImmediate), "assetra_refresh")).toContain(
        "dev-refresh"
      );
    });

    it("POST /auth/refresh rotates cookies and returns 401 when missing or invalid", async () => {
      const app = buildApp();

      const resMissing = await request(app).post("/auth/refresh");
      expect(resMissing.status).toBe(401);
      expect(resMissing.body.code).toBe("UNAUTHORIZED");

      mocks.refreshSession.mockResolvedValueOnce({
        data: { user: null, session: null },
        error: { message: "Token expired" },
      });

      const resInvalid = await request(app)
        .post("/auth/refresh")
        .set("Cookie", ["assetra_refresh=bad-token"]);

      expect(resInvalid.status).toBe(401);
      expect(findCookie(getSetCookies(resInvalid), "assetra_access")).toContain(
        "assetra_access=;"
      );

      mocks.refreshSession.mockResolvedValueOnce({
        data: {
          user: { id: USER_ID, email: "lead@assetra.test" },
          session: {
            access_token: "rotated-access",
            refresh_token: "rotated-refresh",
          },
        },
        error: null,
      });

      const resOk = await request(app)
        .post("/auth/refresh")
        .set("Cookie", ["assetra_refresh=valid-refresh"]);

      expect(resOk.status).toBe(200);
      expect(resOk.body).toEqual({
        success: true,
        user: { id: USER_ID, email: "lead@assetra.test" },
      });
      const cookies = getSetCookies(resOk);
      expect(findCookie(cookies, "assetra_access")).toContain("rotated-access");
      expect(findCookie(cookies, "assetra_refresh")).toContain("rotated-refresh");
    });

    it("POST /auth/logout clears both auth cookies", async () => {
      const app = buildApp();
      const res = await request(app).post("/auth/logout");

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ success: true });
      const cookies = getSetCookies(res);
      expect(findCookie(cookies, "assetra_access")).toMatch(/assetra_access=;/);
      expect(findCookie(cookies, "assetra_refresh")).toMatch(/assetra_refresh=;/);
    });

    it("GET /auth/me returns 401 without cookie and 200 with valid cookie", async () => {
      const app = buildApp();

      const resNoAuth = await request(app).get("/auth/me");
      expect(resNoAuth.status).toBe(401);
      expect(resNoAuth.body.code).toBe("UNAUTHORIZED");

      mocks.getUser.mockResolvedValueOnce({
        data: { user: { id: USER_ID, email: "lead@assetra.test" } },
        error: null,
      });

      const resOk = await request(app)
        .get("/auth/me")
        .set("Cookie", ["assetra_access=valid-access"]);

      expect(resOk.status).toBe(200);
      expect(resOk.body).toEqual({
        success: true,
        user: { id: USER_ID, email: "lead@assetra.test" },
      });
      expect(mocks.getUser).toHaveBeenCalledWith("valid-access");
    });

    it("GET /auth/me supports Authorization Bearer fallback for API testing", async () => {
      mocks.getUser.mockResolvedValueOnce({
        data: { user: { id: USER_ID, email: "api@assetra.test" } },
        error: null,
      });

      const app = buildApp();
      const res = await request(app)
        .get("/auth/me")
        .set("Authorization", "Bearer api-test-token");

      expect(res.status).toBe(200);
      expect(mocks.getUser).toHaveBeenCalledWith("api-test-token");
    });
  });

  describe("requireOrgRole RBAC & cross-tenant IDOR protection", () => {
    function mockMembershipLookup(
      row: { organization_id: string; role: string; audience_tag: string | null } | null
    ) {
      const maybeSingle = vi.fn().mockResolvedValue({ data: row, error: null });
      const eqUser = vi.fn().mockReturnValue({ maybeSingle });
      const eqOrg = vi.fn().mockReturnValue({ eq: eqUser });
      const select = vi.fn().mockReturnValue({ eq: eqOrg });
      mocks.from.mockReturnValue({ select });
      return { eqOrg, eqUser, maybeSingle };
    }

    it("returns 400 INVALID_ORG_ID for non-UUID orgId", async () => {
      mocks.getUser.mockResolvedValueOnce({
        data: { user: { id: USER_ID, email: "lead@assetra.test" } },
        error: null,
      });

      const app = buildApp();
      const res = await request(app)
        .get("/orgs/not-a-uuid/secret")
        .set("Cookie", ["assetra_access=valid-access"]);

      expect(res.status).toBe(400);
      expect(res.body.code).toBe("INVALID_ORG_ID");
    });

    it("Review Focus #3: returns 403 ORG_ACCESS_DENIED when Org A member accesses Org B", async () => {
      mocks.getUser.mockResolvedValueOnce({
        data: { user: { id: USER_ID, email: "user@orga.test" } },
        error: null,
      });
      const lookup = mockMembershipLookup(null);

      const app = buildApp();
      const res = await request(app)
        .get(`/orgs/${ORG_B_ID}/secret`)
        .set("Cookie", ["assetra_access=valid-access"]);

      expect(res.status).toBe(403);
      expect(res.body.code).toBe("ORG_ACCESS_DENIED");
      expect(lookup.eqOrg).toHaveBeenCalledWith("organization_id", ORG_B_ID);
      expect(lookup.eqUser).toHaveBeenCalledWith("user_id", USER_ID);
    });

    it("returns 403 INSUFFICIENT_ROLE for contributor on privileged route", async () => {
      mocks.getUser.mockResolvedValueOnce({
        data: { user: { id: USER_ID, email: "contrib@orga.test" } },
        error: null,
      });
      mockMembershipLookup({
        organization_id: ORG_A_ID,
        role: "contributor",
        audience_tag: "technical",
      });

      const app = buildApp();
      const res = await request(app)
        .get(`/orgs/${ORG_A_ID}/secret`)
        .set("Cookie", ["assetra_access=valid-access"]);

      expect(res.status).toBe(403);
      expect(res.body.code).toBe("INSUFFICIENT_ROLE");
    });

    it("allows security_lead and attaches req.orgMembership", async () => {
      mocks.getUser.mockResolvedValueOnce({
        data: { user: { id: USER_ID, email: "lead@orga.test" } },
        error: null,
      });
      mockMembershipLookup({
        organization_id: ORG_A_ID,
        role: "security_lead",
        audience_tag: "governance",
      });

      const app = buildApp();
      const res = await request(app)
        .get(`/orgs/${ORG_A_ID}/secret`)
        .set("Cookie", ["assetra_access=valid-access"]);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        success: true,
        user: { id: USER_ID, email: "lead@orga.test" },
        orgMembership: {
          organizationId: ORG_A_ID,
          role: "security_lead",
          audienceTag: "governance",
        },
      });
    });
  });

  describe("writeAuditLog & health", () => {
    it("writeAuditLog inserts structured record via supabaseAdmin", async () => {
      const insert = vi.fn().mockResolvedValue({ error: null });
      mocks.from.mockReturnValue({ insert });

      await writeAuditLog({
        organizationId: ORG_A_ID,
        actorUserId: USER_ID,
        entityType: "organization_member",
        entityId: "mem-1",
        action: "role_updated",
        before: { role: "contributor" },
        after: { role: "security_lead" },
        ipAddress: "127.0.0.1",
      });

      expect(mocks.from).toHaveBeenCalledWith("audit_logs");
      expect(insert).toHaveBeenCalledWith({
        organization_id: ORG_A_ID,
        actor_user_id: USER_ID,
        entity_type: "organization_member",
        entity_id: "mem-1",
        action: "role_updated",
        before_json: { role: "contributor" },
        after_json: { role: "security_lead" },
        ip_address: "127.0.0.1",
      });
    });

    it("GET /health reports connected and unreachable cleanly via supabaseAdmin", async () => {
      const app = buildApp();

      mocks.from.mockReturnValueOnce({
        select: vi.fn().mockReturnValue({
          limit: vi.fn().mockResolvedValue({ data: [{ id: "fw-1" }], error: null }),
        }),
      });
      const resConnected = await request(app).get("/health");
      expect(resConnected.status).toBe(200);
      expect(resConnected.body).toMatchObject({
        success: true,
        status: "ok",
        service: "assetra-api",
        supabase: "connected",
      });

      mocks.from.mockReturnValueOnce({
        select: vi.fn().mockReturnValue({
          limit: vi.fn().mockResolvedValue({ data: null, error: { message: "down" } }),
        }),
      });
      const resDown = await request(app).get("/health");
      expect(resDown.status).toBe(200);
      expect(resDown.body).toMatchObject({
        success: true,
        status: "ok",
        service: "assetra-api",
        supabase: "unreachable",
      });
    });
  });

  describe("frameworks API", () => {
    it("GET /frameworks lists active frameworks", async () => {
      mocks.getUser.mockResolvedValueOnce({
        data: { user: { id: USER_ID, email: "lead@orga.test" } },
        error: null,
      });
      const order = vi.fn().mockResolvedValue({
        data: [
          {
            id: "fw-1",
            code: "nist_csf_2",
            name: "NIST Cybersecurity Framework",
            version: "2.0",
            is_active: true,
          },
        ],
        error: null,
      });
      const eq = vi.fn().mockReturnValue({ order });
      const select = vi.fn().mockReturnValue({ eq });
      mocks.from.mockReturnValue({ select });

      const app = buildApp();
      const res = await request(app)
        .get("/frameworks")
        .set("Cookie", ["assetra_access=valid-access"]);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.frameworks).toHaveLength(1);
      expect(res.body.frameworks[0].code).toBe("nist_csf_2");
    });

    it("GET /frameworks/:code/controls returns 404 when missing and mapped controls when found", async () => {
      const app = buildApp();

      mocks.getUser.mockResolvedValueOnce({
        data: { user: { id: USER_ID, email: "lead@orga.test" } },
        error: null,
      });
      mocks.from.mockReturnValueOnce({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          }),
        }),
      });

      const res404 = await request(app)
        .get("/frameworks/unknown/controls")
        .set("Cookie", ["assetra_access=valid-access"]);
      expect(res404.status).toBe(404);
      expect(res404.body.code).toBe("FRAMEWORK_NOT_FOUND");

      mocks.getUser.mockResolvedValueOnce({
        data: { user: { id: USER_ID, email: "lead@orga.test" } },
        error: null,
      });
      mocks.from.mockImplementation((table: string) => {
        if (table === "frameworks") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: "fw-1",
                    code: "nist_csf_2",
                    name: "NIST Cybersecurity Framework",
                    version: "2.0",
                    is_active: true,
                  },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === "framework_domains") {
          return {
            select: () => ({
              eq: () => ({
                order: async () => ({
                  data: [
                    { id: "dom-id", framework_id: "fw-1", code: "ID", name: "Identify", sort_order: 2 },
                    { id: "dom-pr", framework_id: "fw-1", code: "PR", name: "Protect", sort_order: 3 },
                  ],
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === "framework_requirements") {
          return {
            select: () => ({
              in: async () => ({
                data: [
                  { id: "req-1", domain_id: "dom-id", code: "ID.AM-01", title: "Assets", description: null },
                  { id: "req-2", domain_id: "dom-pr", code: "PR.IR-01", title: "Networks", description: null },
                ],
                error: null,
              }),
            }),
          };
        }
        if (table === "control_framework_mappings") {
          return {
            select: () => ({
              in: async () => ({
                data: [
                  { control_id: "ctrl-1", requirement_id: "req-2" },
                  { control_id: "ctrl-1", requirement_id: "req-1" },
                ],
                error: null,
              }),
            }),
          };
        }
        if (table === "controls") {
          return {
            select: () => ({
              in: () => ({
                order: async () => ({
                  data: [
                    {
                      id: "ctrl-1",
                      code: "CTRL-NET-EXPOSURE",
                      title: "Network exposure",
                      plain_question: "Are risky ports blocked?",
                      audience_tag: "technical",
                      applicable_asset_types: ["server"],
                      scoping_tags: ["public_web"],
                      rubric_json: { "1": "None", "2": "Ad-hoc", "3": "Defined", "4": "Managed", "5": "Optimized" },
                      weight: 1,
                      default_target_maturity: 3,
                    },
                  ],
                  error: null,
                }),
              }),
            }),
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      });

      const resOk = await request(app)
        .get("/frameworks/nist_csf_2/controls")
        .set("Cookie", ["assetra_access=valid-access"]);

      expect(resOk.status).toBe(200);
      expect(resOk.body.framework.code).toBe("nist_csf_2");
      expect(resOk.body.domains).toHaveLength(2);
      expect(resOk.body.controls).toHaveLength(1);
      expect(resOk.body.controls[0].domain_code).toBe("ID");
      expect(resOk.body.controls[0].requirements.map((r: { code: string }) => r.code)).toEqual([
        "ID.AM-01",
        "PR.IR-01",
      ]);
    });
  });
});
