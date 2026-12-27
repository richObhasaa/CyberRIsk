import crypto from "crypto";
import cookieParser from "cookie-parser";
import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;

interface Filter {
  type: "eq" | "in" | "is" | "gt" | "neq";
  col: string;
  val: unknown;
}

const state = vi.hoisted(() => ({
  tables: {
    organizations: [] as Row[],
    organization_members: [] as Row[],
    organization_invites: [] as Row[],
    audit_logs: [] as Row[],
  } as Record<string, Row[]>,
  usersByToken: new Map<string, { id: string; email: string; user_metadata?: Record<string, unknown> }>(),
  usersById: new Map<string, { id: string; email: string; user_metadata?: Record<string, unknown> }>(),
  failLookups: new Set<string>(),
  signUp: vi.fn(),
  signInWithPassword: vi.fn(),
  refreshSession: vi.fn(),
  resetPasswordForEmail: vi.fn(),
  verifyOtp: vi.fn(),
  resend: vi.fn(),
  getUser: vi.fn(),
  adminUpdateUserById: vi.fn(),
  adminGetUserById: vi.fn(),
  createSupabaseUserClient: vi.fn(),
}));

function resetState() {
  state.tables.organizations = [];
  state.tables.organization_members = [];
  state.tables.organization_invites = [];
  state.tables.audit_logs = [];
  state.usersByToken.clear();
  state.usersById.clear();
  state.failLookups.clear();
}

function matchesFilters(row: Row, filters: Filter[]): boolean {
  return filters.every((f) => {
    const value = row[f.col];
    if (f.type === "eq") return value === f.val;
    if (f.type === "neq") return value !== f.val;
    if (f.type === "in") return Array.isArray(f.val) && f.val.includes(value);
    if (f.type === "is") return value === f.val;
    if (f.type === "gt") {
      if (value == null || f.val == null) return false;
      return String(value) > String(f.val);
    }
    return false;
  });
}

function createQueryBuilder(table: string) {
  let operation: "select" | "insert" | "update" | "delete" = "select";
  let payload: Row | null = null;
  let headOnly = false;
  let wantsCount = false;
  let orderBy: { col: string; ascending: boolean } | null = null;
  let limitCount: number | null = null;
  let rangeBounds: [number, number] | null = null;
  let cardinality: "many" | "single" | "maybeSingle" = "many";
  const filters: Filter[] = [];

  const getRows = () => {
    if (!state.tables[table]) state.tables[table] = [];
    return state.tables[table];
  };

  const execute = async () => {
    const rows = getRows();

    if (operation === "insert" && payload) {
      const inserted: Row = {
        id: crypto.randomUUID(),
        created_at: new Date().toISOString(),
        ...payload,
      };
      if (table === "organization_invites" && inserted.accepted_at === undefined) {
        inserted.accepted_at = null;
      }
      rows.push(inserted);
      if (cardinality === "single" || cardinality === "maybeSingle") {
        return { data: { ...inserted }, error: null, count: null };
      }
      return { data: [{ ...inserted }], error: null, count: 1 };
    }

    const matched = rows.filter((r) => matchesFilters(r, filters));

    if (operation === "update" && payload) {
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
      state.tables[table] = rows.filter((r) => !matchesFilters(r, filters));
      const deleted = matched.map((r) => ({ ...r }));
      if (cardinality === "maybeSingle") {
        return { data: deleted[0] ?? null, error: null, count: deleted.length };
      }
      return {
        data: deleted,
        error: null,
        count: deleted.length,
      };
    }

    const total = matched.length;
    let result = matched.map((r) => ({ ...r }));
    if (orderBy) {
      const { col, ascending } = orderBy;
      result.sort((a, b) => {
        const av = String(a[col] ?? "");
        const bv = String(b[col] ?? "");
        return ascending ? av.localeCompare(bv) : bv.localeCompare(av);
      });
    }
    if (rangeBounds) {
      result = result.slice(rangeBounds[0], rangeBounds[1] + 1);
    } else if (limitCount !== null) {
      result = result.slice(0, limitCount);
    }

    if (headOnly) {
      return { data: null, error: null, count: wantsCount ? total : null };
    }
    if (cardinality === "single") {
      if (result.length !== 1) {
        return {
          data: null,
          error: { message: `Expected 1 row, got ${result.length}` },
          count: null,
        };
      }
      return { data: result[0], error: null, count: wantsCount ? total : null };
    }
    if (cardinality === "maybeSingle") {
      return {
        data: result[0] ?? null,
        error: null,
        count: wantsCount ? total : null,
      };
    }
    return { data: result, error: null, count: wantsCount ? total : null };
  };

  const builder = {
    select(_cols?: string, opts?: { count?: string; head?: boolean }) {
      if (opts?.count === "exact") wantsCount = true;
      if (opts?.head) headOnly = true;
      return builder;
    },
    insert(row: Row) {
      operation = "insert";
      payload = { ...row };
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
      rangeBounds = [from, to];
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

vi.mock("../../src/db/supabase", () => ({
  supabaseAdmin: {
    auth: {
      getUser: state.getUser,
      admin: {
        updateUserById: state.adminUpdateUserById,
        getUserById: state.adminGetUserById,
      },
    },
    from: vi.fn((table: string) => createQueryBuilder(table)),
  },
  createSupabaseUserClient: state.createSupabaseUserClient,
}));

import { ENV } from "../../src/config/env";
import { errorHandler } from "../../src/middleware/errorHandler";
import authRouter from "../../src/modules/auth/auth.routes";
import { inviteRouter, orgRouter } from "../../src/modules/organizations/org.routes";

const ADMIN = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "admin@acme.test",
  user_metadata: { full_name: "Alice Admin" },
};
const LEAD = {
  id: "22222222-2222-4222-8222-222222222222",
  email: "lead@acme.test",
  user_metadata: { full_name: "Lee Lead" },
};
const AUDITOR = {
  id: "33333333-3333-4333-8333-333333333333",
  email: "auditor@acme.test",
  user_metadata: { full_name: "Ada Auditor" },
};
const CONTRIB = {
  id: "44444444-4444-4444-8444-444444444444",
  email: "contrib@acme.test",
  user_metadata: { full_name: "Cory Contrib" },
};

function buildApp() {
  const app = express();
  app.set("trust proxy", "loopback");
  app.use(express.json());
  app.use(cookieParser());
  app.use("/api/v1/auth", authRouter);
  app.use("/api/v1/orgs", orgRouter);
  app.use("/api/v1/invites", inviteRouter);
  app.use(errorHandler);
  return app;
}

function getSetCookies(res: request.Response): string[] {
  const header = res.headers["set-cookie"];
  if (!header) return [];
  return Array.isArray(header) ? header : [header];
}

function tokenFromInviteUrl(inviteUrl: string): string {
  const prefix = `${ENV.APP_ORIGIN}/invites/`;
  expect(inviteUrl.startsWith(prefix)).toBe(true);
  return inviteUrl.slice(prefix.length);
}

describe("M4 Audit Remediation — Auth, Password Flows, Invites & Audit Log Read", () => {
  const app = buildApp();

  beforeEach(() => {
    vi.clearAllMocks();
    resetState();

    state.usersByToken.set("tok-admin", ADMIN);
    state.usersByToken.set("tok-lead", LEAD);
    state.usersByToken.set("tok-auditor", AUDITOR);
    state.usersByToken.set("tok-contrib", CONTRIB);

    for (const u of [ADMIN, LEAD, AUDITOR, CONTRIB]) {
      state.usersById.set(u.id, u);
    }

    state.getUser.mockImplementation(async (token: string) => {
      const user = state.usersByToken.get(token);
      if (!user) {
        return { data: { user: null }, error: { status: 401, message: "Invalid token" } };
      }
      return { data: { user }, error: null };
    });

    state.adminGetUserById.mockImplementation(async (id: string) => {
      if (state.failLookups.has(id)) {
        throw new Error("boom");
      }
      const user = state.usersById.get(id);
      if (!user) {
        return { data: { user: null }, error: { message: "not found" } };
      }
      return { data: { user }, error: null };
    });

    state.adminUpdateUserById.mockResolvedValue({ data: { user: ADMIN }, error: null });

    state.createSupabaseUserClient.mockReturnValue({
      auth: {
        signUp: state.signUp,
        signInWithPassword: state.signInWithPassword,
        refreshSession: state.refreshSession,
        resetPasswordForEmail: state.resetPasswordForEmail,
        verifyOtp: state.verifyOtp,
        resend: state.resend,
      },
    });
  });

  describe("auth IP forwarding, 429/503 propagation & safe cookie clearing", () => {
    it("passes normalized client IP to createSupabaseUserClient", async () => {
      state.signInWithPassword.mockResolvedValueOnce({
        data: {
          user: ADMIN,
          session: { access_token: "acc", refresh_token: "ref" },
        },
        error: null,
      });

      const res = await request(app)
        .post("/api/v1/auth/login")
        .set("X-Forwarded-For", "203.0.113.42")
        .send({ email: ADMIN.email, password: "password123" });

      expect(res.status).toBe(200);
      expect(state.createSupabaseUserClient).toHaveBeenCalledWith(undefined, {
        clientIp: "203.0.113.42",
      });
    });

    it("propagates 429 RATE_LIMITED on login and refresh without clearing cookies on refresh", async () => {
      state.signInWithPassword.mockResolvedValueOnce({
        data: { user: null, session: null },
        error: { status: 429, code: "over_request_rate_limit", message: "Too many requests" },
      });

      const loginRes = await request(app)
        .post("/api/v1/auth/login")
        .send({ email: ADMIN.email, password: "pw" });

      expect(loginRes.status).toBe(429);
      expect(loginRes.body.code).toBe("RATE_LIMITED");

      state.refreshSession.mockResolvedValueOnce({
        data: { user: null, session: null },
        error: { status: 429, message: "Rate limit exceeded" },
      });

      const refreshRes = await request(app)
        .post("/api/v1/auth/refresh")
        .set("Cookie", ["assetra_refresh=valid-ref"]);

      expect(refreshRes.status).toBe(429);
      expect(refreshRes.body.code).toBe("RATE_LIMITED");
      expect(getSetCookies(refreshRes)).toHaveLength(0);
    });

    it("returns 503 AUTH_SERVICE_UNAVAILABLE on transient error or thrown network error on refresh WITHOUT clearing cookies", async () => {
      state.refreshSession.mockResolvedValueOnce({
        data: { user: null, session: null },
        error: { status: 503, name: "AuthRetryableFetchError", message: "Service down" },
      });

      const res503 = await request(app)
        .post("/api/v1/auth/refresh")
        .set("Cookie", ["assetra_refresh=valid-ref"]);

      expect(res503.status).toBe(503);
      expect(res503.body.code).toBe("AUTH_SERVICE_UNAVAILABLE");
      expect(getSetCookies(res503)).toHaveLength(0);

      state.refreshSession.mockRejectedValueOnce(new TypeError("fetch failed"));

      const resThrown = await request(app)
        .post("/api/v1/auth/refresh")
        .set("Cookie", ["assetra_refresh=valid-ref"]);

      expect(resThrown.status).toBe(503);
      expect(resThrown.body.code).toBe("AUTH_SERVICE_UNAVAILABLE");
      expect(getSetCookies(resThrown)).toHaveLength(0);
    });

    it("clears cookies on refresh when Supabase returns a definite 400/401 invalid token error", async () => {
      state.refreshSession.mockResolvedValueOnce({
        data: { user: null, session: null },
        error: { status: 400, code: "refresh_token_not_found", message: "Invalid Refresh Token" },
      });

      const res = await request(app)
        .post("/api/v1/auth/refresh")
        .set("Cookie", ["assetra_refresh=revoked-ref"]);

      expect(res.status).toBe(401);
      expect(res.body.code).toBe("UNAUTHORIZED");
      const cookies = getSetCookies(res);
      expect(cookies.some((c) => c.startsWith("assetra_access=;"))).toBe(true);
      expect(cookies.some((c) => c.startsWith("assetra_refresh=;"))).toBe(true);
    });

    it("propagates 429 and 503 on register", async () => {
      state.signUp.mockResolvedValueOnce({
        data: { user: null, session: null },
        error: { code: "over_email_send_rate_limit", message: "email rate limit" },
      });

      const res429 = await request(app)
        .post("/api/v1/auth/register")
        .send({ email: "new@acme.test", password: "password123" });
      expect(res429.status).toBe(429);
      expect(res429.body.code).toBe("RATE_LIMITED");

      state.signUp.mockRejectedValueOnce(new Error("ECONNRESET"));
      const res503 = await request(app)
        .post("/api/v1/auth/register")
        .send({ email: "new@acme.test", password: "password123" });
      expect(res503.status).toBe(503);
      expect(res503.body.code).toBe("AUTH_SERVICE_UNAVAILABLE");
    });
  });

  describe("password reset, change password & resend confirmation", () => {
    it("POST /forgot-password returns generic 200 and propagates 429/503", async () => {
      state.resetPasswordForEmail.mockResolvedValueOnce({
        error: { status: 400, message: "User not found" },
      });

      const okRes = await request(app)
        .post("/api/v1/auth/forgot-password")
        .send({ email: "missing@acme.test" });

      expect(okRes.status).toBe(200);
      expect(okRes.body).toEqual({
        success: true,
        message: "If an account exists for that email, a password reset link has been sent.",
      });
      expect(state.resetPasswordForEmail).toHaveBeenCalledWith("missing@acme.test", {
        redirectTo: `${ENV.APP_ORIGIN}/auth/reset-password`,
      });

      state.resetPasswordForEmail.mockResolvedValueOnce({
        error: { status: 429, message: "too many requests" },
      });
      const res429 = await request(app)
        .post("/api/v1/auth/forgot-password")
        .send({ email: ADMIN.email });
      expect(res429.status).toBe(429);
      expect(res429.body.code).toBe("RATE_LIMITED");
    });

    it("POST /reset-password supports both recovery access_token and token_hash and rejects non-recovery/invalid/missing tokens", async () => {
      const makeJwt = (payload: Record<string, unknown>) =>
        `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.sig`;

      const missingRes = await request(app)
        .post("/api/v1/auth/reset-password")
        .send({ password: "newpassword123" });
      expect(missingRes.status).toBe(422);

      // Normal password-login session JWT must be rejected as a recovery token
      const regularJwt = makeJwt({ sub: ADMIN.id, amr: [{ method: "password" }] });
      state.usersByToken.set(regularJwt, ADMIN);
      const regularRes = await request(app)
        .post("/api/v1/auth/reset-password")
        .send({ access_token: regularJwt, password: "newpassword123" });
      expect(regularRes.status).toBe(401);
      expect(regularRes.body.code).toBe("INVALID_RESET_TOKEN");
      expect(state.adminUpdateUserById).not.toHaveBeenCalled();

      // Valid recovery access_token flow
      const recoveryJwt = makeJwt({ sub: ADMIN.id, amr: [{ method: "recovery" }] });
      state.usersByToken.set(recoveryJwt, ADMIN);
      const accessRes = await request(app)
        .post("/api/v1/auth/reset-password")
        .send({ access_token: recoveryJwt, password: "newpassword123" });

      expect(accessRes.status).toBe(200);
      expect(accessRes.body.success).toBe(true);
      expect(state.adminUpdateUserById).toHaveBeenCalledWith(ADMIN.id, {
        password: "newpassword123",
      });
      expect(getSetCookies(accessRes).some((c) => c.startsWith("assetra_access=;"))).toBe(true);

      // token_hash flow
      state.verifyOtp.mockResolvedValueOnce({
        data: { user: LEAD },
        error: null,
      });
      const hashRes = await request(app)
        .post("/api/v1/auth/reset-password")
        .send({ token_hash: "otp-hash-123", password: "newpassword456" });

      expect(hashRes.status).toBe(200);
      expect(state.verifyOtp).toHaveBeenCalledWith({
        token_hash: "otp-hash-123",
        type: "recovery",
      });
      expect(state.adminUpdateUserById).toHaveBeenCalledWith(LEAD.id, {
        password: "newpassword456",
      });

      // invalid token_hash
      state.verifyOtp.mockResolvedValueOnce({
        data: { user: null },
        error: { status: 403, message: "Token expired" },
      });
      const invalidRes = await request(app)
        .post("/api/v1/auth/reset-password")
        .send({ token_hash: "bad-hash", password: "newpassword789" });
      expect(invalidRes.status).toBe(401);
      expect(invalidRes.body.code).toBe("INVALID_RESET_TOKEN");
    });

    it("POST /change-password verifies current password, updates password, and refreshes cookies", async () => {
      state.signInWithPassword.mockResolvedValueOnce({
        data: { user: null, session: null },
        error: { status: 400, message: "Invalid login credentials" },
      });

      const wrongRes = await request(app)
        .post("/api/v1/auth/change-password")
        .set("Authorization", "Bearer tok-admin")
        .send({ current_password: "wrong", new_password: "brandnewpassword1" });

      expect(wrongRes.status).toBe(401);
      expect(wrongRes.body.code).toBe("INVALID_CREDENTIALS");

      state.signInWithPassword
        .mockResolvedValueOnce({
          data: { user: ADMIN, session: { access_token: "old-a", refresh_token: "old-r" } },
          error: null,
        })
        .mockResolvedValueOnce({
          data: { user: ADMIN, session: { access_token: "fresh-a", refresh_token: "fresh-r" } },
          error: null,
        });

      const okRes = await request(app)
        .post("/api/v1/auth/change-password")
        .set("Authorization", "Bearer tok-admin")
        .send({ current_password: "oldpassword1", new_password: "brandnewpassword1" });

      expect(okRes.status).toBe(200);
      expect(okRes.body).toEqual({
        success: true,
        message: "Password changed successfully.",
      });
      expect(state.adminUpdateUserById).toHaveBeenCalledWith(ADMIN.id, {
        password: "brandnewpassword1",
      });
      const cookies = getSetCookies(okRes);
      expect(cookies.some((c) => c.includes("assetra_access=fresh-a"))).toBe(true);
      expect(cookies.some((c) => c.includes("assetra_refresh=fresh-r"))).toBe(true);
    });

    it("POST /resend-confirmation returns generic 200 and propagates 503", async () => {
      state.resend.mockResolvedValueOnce({
        error: { status: 400, message: "Email already confirmed" },
      });

      const okRes = await request(app)
        .post("/api/v1/auth/resend-confirmation")
        .send({ email: ADMIN.email });

      expect(okRes.status).toBe(200);
      expect(okRes.body.success).toBe(true);
      expect(state.resend).toHaveBeenCalledWith({
        type: "signup",
        email: ADMIN.email,
      });

      state.resend.mockResolvedValueOnce({
        error: { status: 500, message: "SMTP down" },
      });
      const res503 = await request(app)
        .post("/api/v1/auth/resend-confirmation")
        .send({ email: ADMIN.email });
      expect(res503.status).toBe(503);
      expect(res503.body.code).toBe("AUTH_SERVICE_UNAVAILABLE");
    });
  });

  describe("cancel invite, void leftover invites & audit logs read API", () => {
    it("DELETE /orgs/:orgId/invites/:inviteId cancels pending invite and rejects accepted/missing", async () => {
      const orgRes = await request(app)
        .post("/api/v1/orgs")
        .set("Authorization", "Bearer tok-admin")
        .send({ name: "Invite Cancel Org" });
      const orgId = orgRes.body.organization.id as string;

      const invRes = await request(app)
        .post(`/api/v1/orgs/${orgId}/invites`)
        .set("Authorization", "Bearer tok-admin")
        .send({ email: "temp@acme.test", role: "auditor" });
      const inviteId = invRes.body.invite.id as string;

      const cancelRes = await request(app)
        .delete(`/api/v1/orgs/${orgId}/invites/${inviteId}`)
        .set("Authorization", "Bearer tok-admin");
      expect(cancelRes.status).toBe(200);
      expect(cancelRes.body).toEqual({ success: true });
      expect(state.tables.organization_invites).toHaveLength(0);
      expect(state.tables.audit_logs.some((l) => l.action === "INVITE_CANCELLED")).toBe(true);

      // Missing now -> 404
      const missingRes = await request(app)
        .delete(`/api/v1/orgs/${orgId}/invites/${inviteId}`)
        .set("Authorization", "Bearer tok-admin");
      expect(missingRes.status).toBe(404);
      expect(missingRes.body.code).toBe("INVITE_NOT_FOUND");

      // Accepted -> 409
      const inv2 = await request(app)
        .post(`/api/v1/orgs/${orgId}/invites`)
        .set("Authorization", "Bearer tok-admin")
        .send({ email: CONTRIB.email, role: "contributor" });
      const rawTok = tokenFromInviteUrl(inv2.body.invite.inviteUrl);
      await request(app)
        .post(`/api/v1/invites/${rawTok}/accept`)
        .set("Authorization", "Bearer tok-contrib");

      const acceptedRes = await request(app)
        .delete(`/api/v1/orgs/${orgId}/invites/${inv2.body.invite.id}`)
        .set("Authorization", "Bearer tok-admin");
      expect(acceptedRes.status).toBe(409);
      expect(acceptedRes.body.code).toBe("INVITE_ALREADY_ACCEPTED");
    });

    it("voids leftover unaccepted invites on acceptInvite and removeMember", async () => {
      const orgRes = await request(app)
        .post("/api/v1/orgs")
        .set("Authorization", "Bearer tok-admin")
        .send({ name: "Void Org" });
      const orgId = orgRes.body.organization.id as string;

      // Two invites for CONTRIB in same org
      const inv1 = await request(app)
        .post(`/api/v1/orgs/${orgId}/invites`)
        .set("Authorization", "Bearer tok-admin")
        .send({ email: CONTRIB.email, role: "contributor" });
      await request(app)
        .post(`/api/v1/orgs/${orgId}/invites`)
        .set("Authorization", "Bearer tok-admin")
        .send({ email: CONTRIB.email, role: "auditor" });

      const tok1 = tokenFromInviteUrl(inv1.body.invite.inviteUrl);
      const acceptRes = await request(app)
        .post(`/api/v1/invites/${tok1}/accept`)
        .set("Authorization", "Bearer tok-contrib");
      expect(acceptRes.status).toBe(200);

      // Only the accepted invite remains; the other unaccepted invite is deleted
      const remainingAfterAccept = state.tables.organization_invites.filter(
        (i) => i.organization_id === orgId && i.email === CONTRIB.email
      );
      expect(remainingAfterAccept).toHaveLength(1);
      expect(remainingAfterAccept[0].id).toBe(inv1.body.invite.id);
      expect(remainingAfterAccept[0].accepted_at).not.toBeNull();

      // Create another pending invite for CONTRIB, then remove CONTRIB
      await request(app)
        .post(`/api/v1/orgs/${orgId}/invites`)
        .set("Authorization", "Bearer tok-admin")
        .send({ email: CONTRIB.email, role: "security_lead" });

      const contribMember = state.tables.organization_members.find(
        (m) => m.organization_id === orgId && m.user_id === CONTRIB.id
      )!;
      const removeRes = await request(app)
        .delete(`/api/v1/orgs/${orgId}/members/${contribMember.id}`)
        .set("Authorization", "Bearer tok-admin");
      expect(removeRes.status).toBe(200);

      const unacceptedAfterRemove = state.tables.organization_invites.filter(
        (i) => i.organization_id === orgId && i.email === CONTRIB.email && i.accepted_at === null
      );
      expect(unacceptedAfterRemove).toHaveLength(0);
    });

    it("GET /orgs/:orgId/audit-logs enforces RBAC, filters, pagination, and actor enrichment", async () => {
      const orgRes = await request(app)
        .post("/api/v1/orgs")
        .set("Authorization", "Bearer tok-admin")
        .send({ name: "Audit Org" });
      const orgId = orgRes.body.organization.id as string;

      // Add lead, auditor, contributor
      for (const [user, role] of [
        [LEAD, "security_lead"],
        [AUDITOR, "auditor"],
        [CONTRIB, "contributor"],
      ] as const) {
        const inv = await request(app)
          .post(`/api/v1/orgs/${orgId}/invites`)
          .set("Authorization", "Bearer tok-admin")
          .send({ email: user.email, role });
        const tok = tokenFromInviteUrl(inv.body.invite.inviteUrl);
        await request(app)
          .post(`/api/v1/invites/${tok}/accept`)
          .set("Authorization", `Bearer tok-${role === "security_lead" ? "lead" : role === "auditor" ? "auditor" : "contrib"}`);
      }

      state.failLookups.add(AUDITOR.id);

      // Allowed roles: org_admin, security_lead, auditor
      for (const tok of ["tok-admin", "tok-lead", "tok-auditor"]) {
        const res = await request(app)
          .get(`/api/v1/orgs/${orgId}/audit-logs?limit=2&offset=0`)
          .set("Authorization", `Bearer ${tok}`);
        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        expect(res.body.logs).toHaveLength(2);
        expect(res.body.total).toBeGreaterThanOrEqual(7);
      }

      // Filter by action
      const filteredRes = await request(app)
        .get(`/api/v1/orgs/${orgId}/audit-logs?action=INVITE_ACCEPTED`)
        .set("Authorization", "Bearer tok-admin");
      expect(filteredRes.status).toBe(200);
      expect(filteredRes.body.total).toBe(3);
      const leadLog = filteredRes.body.logs.find((l: Row) => l.actor_user_id === LEAD.id);
      const auditorLog = filteredRes.body.logs.find((l: Row) => l.actor_user_id === AUDITOR.id);
      expect(leadLog.actor_name).toBe("Lee Lead");
      expect(leadLog.actor_email).toBe(LEAD.email);
      expect(auditorLog.actor_name).toBeNull();
      expect(auditorLog.actor_email).toBeNull();

      // Contributor forbidden
      const contribRes = await request(app)
        .get(`/api/v1/orgs/${orgId}/audit-logs`)
        .set("Authorization", "Bearer tok-contrib");
      expect(contribRes.status).toBe(403);
      expect(contribRes.body.code).toBe("INSUFFICIENT_ROLE");
    });
  });
});
