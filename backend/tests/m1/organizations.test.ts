import crypto from "crypto";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;

interface Filter {
  type: "eq" | "in" | "is" | "gt";
  col: string;
  val: unknown;
}

const store = vi.hoisted(() => ({
  tables: {
    organizations: [] as Row[],
    organization_members: [] as Row[],
    organization_invites: [] as Row[],
    audit_logs: [] as Row[],
    frameworks: [] as Row[],
  } as Record<string, Row[]>,
  usersByToken: new Map<string, { id: string; email: string }>(),
  fullNames: new Map<string, string>(),
  failLookups: new Set<string>(),
  lookedUp: [] as string[],
}));

function resetStore() {
  store.tables.organizations = [];
  store.tables.organization_members = [];
  store.tables.organization_invites = [];
  store.tables.audit_logs = [];
  store.tables.frameworks = [];
  store.usersByToken.clear();
  store.fullNames.clear();
  store.failLookups.clear();
  store.lookedUp = [];
}

function matchesFilters(row: Row, filters: Filter[]): boolean {
  return filters.every((f) => {
    const value = row[f.col];
    if (f.type === "eq") return value === f.val;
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
  let cardinality: "many" | "single" | "maybeSingle" = "many";
  const filters: Filter[] = [];

  const getRows = () => {
    if (!store.tables[table]) store.tables[table] = [];
    return store.tables[table];
  };

  const execute = async () => {
    const rows = getRows();

    if (operation === "insert" && payload) {
      if (table === "organization_members") {
        const duplicate = rows.some(
          (r) =>
            r.organization_id === payload!.organization_id &&
            r.user_id === payload!.user_id
        );
        if (duplicate) {
          return {
            data: null,
            error: { code: "23505", message: "duplicate key value" },
            count: null,
          };
        }
      }
      if (table === "organizations") {
        const duplicateSlug = rows.some((r) => r.slug === payload!.slug);
        if (duplicateSlug) {
          return {
            data: null,
            error: { code: "23505", message: "duplicate slug" },
            count: null,
          };
        }
      }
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
      const remaining = rows.filter((r) => !matchesFilters(r, filters));
      store.tables[table] = remaining;
      return { data: matched.map((r) => ({ ...r })), error: null, count: matched.length };
    }

    // select
    let result = matched.map((r) => ({ ...r }));
    if (orderBy) {
      const { col, ascending } = orderBy;
      result.sort((a, b) => {
        const av = String(a[col] ?? "");
        const bv = String(b[col] ?? "");
        return ascending ? av.localeCompare(bv) : bv.localeCompare(av);
      });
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
    single() {
      cardinality = "single";
      return execute();
    },
    maybeSingle() {
      cardinality = "maybeSingle";
      return execute();
    },
    then<TResult1 = Awaited<ReturnType<typeof execute>>, TResult2 = never>(
      onfulfilled?: ((value: Awaited<ReturnType<typeof execute>>) => TResult1 | PromiseLike<TResult1>) | null,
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
      getUser: vi.fn(async (token: string) => {
        const user = store.usersByToken.get(token);
        if (!user) {
          return { data: { user: null }, error: { message: "Invalid token" } };
        }
        return { data: { user }, error: null };
      }),
      admin: {
        getUserById: vi.fn(async (id: string) => {
          store.lookedUp.push(id);
          if (store.failLookups.has(id)) throw new Error("lookup failed");
          const user = [...store.usersByToken.values()].find((u) => u.id === id);
          if (!user) return { data: { user: null }, error: { message: "not found" } };
          const fullName = store.fullNames.get(id);
          return {
            data: {
              user: {
                ...user,
                phone: "+10000000000",
                user_metadata: fullName ? { full_name: fullName } : {},
              },
            },
            error: null,
          };
        }),
      },
    },
    from: vi.fn((table: string) => createQueryBuilder(table)),
  },
  createSupabaseUserClient: vi.fn(),
}));

import { ENV } from "../../src/config/env";
import { createApp } from "../../src/index";

const USER_1 = { id: "11111111-1111-4111-8111-111111111111", email: "alice@acme.test" };
const USER_2 = { id: "22222222-2222-4222-8222-222222222222", email: "bob@other.test" };
const USER_3 = { id: "33333333-3333-4333-8333-333333333333", email: "carol@acme.test" };

function sha256(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function tokenFromInviteUrl(inviteUrl: string): string {
  const prefix = `${ENV.APP_ORIGIN}/invites/`;
  expect(inviteUrl.startsWith(prefix)).toBe(true);
  return inviteUrl.slice(prefix.length);
}

describe("M1 Task 4 — Multi-Org Management, Copyable Invites & App Wiring", () => {
  const app = createApp();

  beforeEach(() => {
    resetStore();
    store.usersByToken.set("tok-alice", USER_1);
    store.usersByToken.set("tok-bob", USER_2);
    store.usersByToken.set("tok-carol", USER_3);
  });

  it("Review Focus #1: duplicate org names create distinct orgs with unique slugs and isolated membership", async () => {
    const res1 = await request(app)
      .post("/api/v1/orgs")
      .set("Authorization", "Bearer tok-alice")
      .send({
        name: "Acme Corp",
        business_sector: "FinTech",
        employee_range: "50-200",
      });

    const res2 = await request(app)
      .post("/api/v1/orgs")
      .set("Authorization", "Bearer tok-bob")
      .send({ name: "Acme Corp" });

    expect(res1.status).toBe(201);
    expect(res2.status).toBe(201);
    expect(res1.body.success).toBe(true);
    expect(res2.body.success).toBe(true);

    const org1 = res1.body.organization;
    const org2 = res2.body.organization;

    expect(org1.id).not.toBe(org2.id);
    expect(org1.slug).not.toBe(org2.slug);
    expect(org1.slug).toMatch(/^acme-corp-[a-f0-9]{6}$/);
    expect(org2.slug).toMatch(/^acme-corp-[a-f0-9]{6}$/);
    expect(org1.role).toBe("org_admin");
    expect(org2.role).toBe("org_admin");

    const org1Members = store.tables.organization_members.filter(
      (m) => m.organization_id === org1.id
    );
    expect(org1Members).toHaveLength(1);
    expect(org1Members[0].user_id).toBe(USER_1.id);

    const bobOrgs = await request(app)
      .get("/api/v1/orgs")
      .set("Authorization", "Bearer tok-bob");
    expect(bobOrgs.status).toBe(200);
    expect(bobOrgs.body.organizations).toHaveLength(1);
    expect(bobOrgs.body.organizations[0].id).toBe(org2.id);

    expect(store.tables.audit_logs.map((l) => l.action)).toEqual([
      "ORG_CREATED",
      "ORG_CREATED",
    ]);
  });

  it("Review Focus #3: non-member calling GET /api/v1/orgs/:orgId/members returns 403 ORG_ACCESS_DENIED", async () => {
    const createRes = await request(app)
      .post("/api/v1/orgs")
      .set("Authorization", "Bearer tok-alice")
      .send({ name: "Alice Org" });
    const orgId = createRes.body.organization.id;

    const bobRes = await request(app)
      .get(`/api/v1/orgs/${orgId}/members`)
      .set("Authorization", "Bearer tok-bob");

    expect(bobRes.status).toBe(403);
    expect(bobRes.body.code).toBe("ORG_ACCESS_DENIED");
  });

  it("returns full_name and email for members of the org only, tolerating failed lookups", async () => {
    store.fullNames.set(USER_1.id, "Alice Admin");
    const createRes = await request(app)
      .post("/api/v1/orgs")
      .set("Authorization", "Bearer tok-alice")
      .send({ name: "Names Org" });
    const orgId = createRes.body.organization.id;
    store.tables.organization_members.push({
      id: "m-carol",
      organization_id: orgId,
      user_id: USER_3.id,
      role: "contributor",
      audience_tag: null,
      created_at: new Date().toISOString(),
    });
    store.failLookups.add(USER_3.id);

    const res = await request(app)
      .get(`/api/v1/orgs/${orgId}/members`)
      .set("Authorization", "Bearer tok-alice");
    expect(res.status).toBe(200);
    const alice = res.body.members.find((m: { user_id: string }) => m.user_id === USER_1.id);
    const carol = res.body.members.find((m: { user_id: string }) => m.user_id === USER_3.id);
    expect(alice).toMatchObject({ full_name: "Alice Admin", email: USER_1.email });
    expect(carol).toMatchObject({ full_name: null, email: null });
    expect(JSON.stringify(res.body)).not.toContain("+10000000000");
    expect(store.lookedUp.sort()).toEqual([USER_1.id, USER_3.id].sort());
    expect(store.lookedUp).not.toContain(USER_2.id);

    store.failLookups.clear();
    const asCarol = await request(app)
      .get(`/api/v1/orgs/${orgId}/members`)
      .set("Authorization", "Bearer tok-carol");
    expect(asCarol.status).toBe(200);
    expect(asCarol.body.members[0]).toHaveProperty("email");

    const bob = await request(app)
      .get(`/api/v1/orgs/${orgId}/members`)
      .set("Authorization", "Bearer tok-bob");
    expect(bob.status).toBe(403);
  });

  it("creates hashed copyable invite URLs and hides pending invites from non-admins", async () => {
    const createRes = await request(app)
      .post("/api/v1/orgs")
      .set("Authorization", "Bearer tok-alice")
      .send({ name: "Invite Org" });
    const orgId = createRes.body.organization.id;

    const inviteRes = await request(app)
      .post(`/api/v1/orgs/${orgId}/invites`)
      .set("Authorization", "Bearer tok-alice")
      .send({
        email: "CAROL@ACME.TEST",
        role: "contributor",
        audience_tag: "technical",
      });

    expect(inviteRes.status).toBe(201);
    expect(inviteRes.body.invite.email).toBe("carol@acme.test");
    expect(inviteRes.body.invite.role).toBe("contributor");
    expect(inviteRes.body.invite.audience_tag).toBe("technical");

    const rawToken = tokenFromInviteUrl(inviteRes.body.invite.inviteUrl);
    expect(rawToken).toMatch(/^[a-f0-9]{64}$/);

    const storedInvite = store.tables.organization_invites[0];
    expect(storedInvite.token_hash).toBe(sha256(rawToken));
    expect(storedInvite.token_hash).not.toBe(rawToken);
    expect(JSON.stringify(storedInvite)).not.toContain(rawToken);

    const ttlMs = new Date(inviteRes.body.invite.expires_at).getTime() - Date.now();
    expect(ttlMs).toBeGreaterThan(6.9 * 24 * 60 * 60 * 1000);
    expect(ttlMs).toBeLessThan(7.1 * 24 * 60 * 60 * 1000);

    // Seed an expired invite that should be excluded from admin pending list
    store.tables.organization_invites.push({
      id: crypto.randomUUID(),
      organization_id: orgId,
      email: "expired@acme.test",
      role: "auditor",
      audience_tag: null,
      token_hash: sha256("expired-token"),
      invited_by: USER_1.id,
      expires_at: new Date(Date.now() - 60_000).toISOString(),
      accepted_at: null,
      created_at: new Date().toISOString(),
    });

    const adminList = await request(app)
      .get(`/api/v1/orgs/${orgId}/members`)
      .set("Authorization", "Bearer tok-alice");
    expect(adminList.status).toBe(200);
    expect(adminList.body.members).toHaveLength(1);
    expect(adminList.body.pendingInvites).toHaveLength(1);
    expect(adminList.body.pendingInvites[0].email).toBe("carol@acme.test");

    // Accept invite as Carol, then verify non-admin does not see pendingInvites or invite others
    const acceptRes = await request(app)
      .post(`/api/v1/invites/${rawToken}/accept`)
      .set("Authorization", "Bearer tok-carol");
    expect(acceptRes.status).toBe(200);

    const carolList = await request(app)
      .get(`/api/v1/orgs/${orgId}/members`)
      .set("Authorization", "Bearer tok-carol");
    expect(carolList.status).toBe(200);
    expect(carolList.body.members).toHaveLength(2);
    expect(carolList.body.pendingInvites).toBeUndefined();

    const carolInvite = await request(app)
      .post(`/api/v1/orgs/${orgId}/invites`)
      .set("Authorization", "Bearer tok-carol")
      .send({ email: "dave@acme.test", role: "auditor" });
    expect(carolInvite.status).toBe(403);
    expect(carolInvite.body.code).toBe("INSUFFICIENT_ROLE");
  });

  it("Review Focus #2: enforces invite email match, expiry, single-use, missing token, and duplicate membership", async () => {
    const createRes = await request(app)
      .post("/api/v1/orgs")
      .set("Authorization", "Bearer tok-alice")
      .send({ name: "Security Co" });
    const orgId = createRes.body.organization.id;

    // Unknown token -> 404
    const notFoundRes = await request(app)
      .post("/api/v1/invites/does-not-exist-token/accept")
      .set("Authorization", "Bearer tok-carol");
    expect(notFoundRes.status).toBe(404);
    expect(notFoundRes.body.code).toBe("INVITE_NOT_FOUND");

    // Expired token -> 410 INVITE_EXPIRED
    const expiredRaw = crypto.randomBytes(32).toString("hex");
    store.tables.organization_invites.push({
      id: crypto.randomUUID(),
      organization_id: orgId,
      email: USER_3.email,
      role: "auditor",
      audience_tag: "governance",
      token_hash: sha256(expiredRaw),
      invited_by: USER_1.id,
      expires_at: new Date(Date.now() - 1000).toISOString(),
      accepted_at: null,
      created_at: new Date().toISOString(),
    });
    const expiredRes = await request(app)
      .post(`/api/v1/invites/${expiredRaw}/accept`)
      .set("Authorization", "Bearer tok-carol");
    expect(expiredRes.status).toBe(410);
    expect(expiredRes.body.code).toBe("INVITE_EXPIRED");

    // Valid invite for Carol
    const inviteRes = await request(app)
      .post(`/api/v1/orgs/${orgId}/invites`)
      .set("Authorization", "Bearer tok-alice")
      .send({
        email: USER_3.email,
        role: "security_lead",
        audience_tag: "governance",
      });
    const rawToken = tokenFromInviteUrl(inviteRes.body.invite.inviteUrl);

    // Wrong email (Bob) -> 403 INVITE_EMAIL_MISMATCH
    const wrongEmailRes = await request(app)
      .post(`/api/v1/invites/${rawToken}/accept`)
      .set("Authorization", "Bearer tok-bob");
    expect(wrongEmailRes.status).toBe(403);
    expect(wrongEmailRes.body.code).toBe("INVITE_EMAIL_MISMATCH");

    // Valid accept (Carol) -> 200
    const acceptRes = await request(app)
      .post(`/api/v1/invites/${rawToken}/accept`)
      .set("Authorization", "Bearer tok-carol");
    expect(acceptRes.status).toBe(200);
    expect(acceptRes.body).toEqual({
      success: true,
      membership: {
        organization_id: orgId,
        role: "security_lead",
        audience_tag: "governance",
      },
    });

    // Second accept -> 410 INVITE_ALREADY_USED
    const reuseRes = await request(app)
      .post(`/api/v1/invites/${rawToken}/accept`)
      .set("Authorization", "Bearer tok-carol");
    expect(reuseRes.status).toBe(410);
    expect(reuseRes.body.code).toBe("INVITE_ALREADY_USED");

    // Fresh invite for already-member Carol -> 409 ALREADY_MEMBER
    const dupInviteRes = await request(app)
      .post(`/api/v1/orgs/${orgId}/invites`)
      .set("Authorization", "Bearer tok-alice")
      .send({ email: USER_3.email, role: "auditor" });
    const dupToken = tokenFromInviteUrl(dupInviteRes.body.invite.inviteUrl);
    const alreadyRes = await request(app)
      .post(`/api/v1/invites/${dupToken}/accept`)
      .set("Authorization", "Bearer tok-carol");
    expect(alreadyRes.status).toBe(409);
    expect(alreadyRes.body.code).toBe("ALREADY_MEMBER");
  });

  it("Review Focus #4: protects the last org_admin from demotion/removal until a second admin exists", async () => {
    const createRes = await request(app)
      .post("/api/v1/orgs")
      .set("Authorization", "Bearer tok-alice")
      .send({ name: "Guard Org" });
    const orgId = createRes.body.organization.id;

    const aliceMember = store.tables.organization_members.find(
      (m) => m.organization_id === orgId && m.user_id === USER_1.id
    )!;

    // Cannot demote sole admin
    const demoteSoleRes = await request(app)
      .patch(`/api/v1/orgs/${orgId}/members/${aliceMember.id}`)
      .set("Authorization", "Bearer tok-alice")
      .send({ role: "security_lead" });
    expect(demoteSoleRes.status).toBe(409);
    expect(demoteSoleRes.body.code).toBe("LAST_ORG_ADMIN");

    // Cannot remove sole admin
    const removeSoleRes = await request(app)
      .delete(`/api/v1/orgs/${orgId}/members/${aliceMember.id}`)
      .set("Authorization", "Bearer tok-alice");
    expect(removeSoleRes.status).toBe(409);
    expect(removeSoleRes.body.code).toBe("LAST_ORG_ADMIN");

    // Updating non-existent member -> 404
    const missingMemberRes = await request(app)
      .patch(`/api/v1/orgs/${orgId}/members/99999999-9999-4999-8999-999999999999`)
      .set("Authorization", "Bearer tok-alice")
      .send({ role: "auditor" });
    expect(missingMemberRes.status).toBe(404);
    expect(missingMemberRes.body.code).toBe("MEMBER_NOT_FOUND");

    // Invite & accept Carol as second org_admin
    const inviteRes = await request(app)
      .post(`/api/v1/orgs/${orgId}/invites`)
      .set("Authorization", "Bearer tok-alice")
      .send({ email: USER_3.email, role: "org_admin" });
    const rawToken = tokenFromInviteUrl(inviteRes.body.invite.inviteUrl);
    await request(app)
      .post(`/api/v1/invites/${rawToken}/accept`)
      .set("Authorization", "Bearer tok-carol");

    // Now demoting Alice succeeds
    const demoteOkRes = await request(app)
      .patch(`/api/v1/orgs/${orgId}/members/${aliceMember.id}`)
      .set("Authorization", "Bearer tok-alice")
      .send({ role: "security_lead", audience_tag: "business" });
    expect(demoteOkRes.status).toBe(200);
    expect(demoteOkRes.body.member.role).toBe("security_lead");
    expect(demoteOkRes.body.member.audience_tag).toBe("business");

    // Carol (now sole org_admin) removes Alice -> succeeds
    const removeOkRes = await request(app)
      .delete(`/api/v1/orgs/${orgId}/members/${aliceMember.id}`)
      .set("Authorization", "Bearer tok-carol");
    expect(removeOkRes.status).toBe(200);
    expect(removeOkRes.body).toEqual({ success: true });

    const carolMember = store.tables.organization_members.find(
      (m) => m.organization_id === orgId && m.user_id === USER_3.id
    )!;
    // Carol is now sole org_admin again -> protected
    const removeCarolRes = await request(app)
      .delete(`/api/v1/orgs/${orgId}/members/${carolMember.id}`)
      .set("Authorization", "Bearer tok-carol");
    expect(removeCarolRes.status).toBe(409);
    expect(removeCarolRes.body.code).toBe("LAST_ORG_ADMIN");

    const actions = store.tables.audit_logs.map((l) => l.action);
    expect(actions).toContain("MEMBER_UPDATED");
    expect(actions).toContain("MEMBER_REMOVED");
  });

  it("unmounts legacy unauthenticated routes, serves /api/v1/health, and rejects malformed JSON with 400", async () => {
    const urlRes = await request(app).post("/api/url/audit").send({ url: "https://example.com" });
    expect(urlRes.status).toBe(404);
    expect(urlRes.body).toEqual({
      success: false,
      code: "NOT_FOUND",
      message: "Route not found",
    });

    const chatRes = await request(app).post("/api/chatbot/chat").send({ message: "hi" });
    expect(chatRes.status).toBe(404);
    expect(chatRes.body.code).toBe("NOT_FOUND");

    const healthRes = await request(app).get("/api/v1/health");
    expect(healthRes.status).toBe(200);
    expect(healthRes.body.service).toBe("assetra-api");
    expect(healthRes.body.supabase).toBe("connected");
    expect(healthRes.headers["x-content-type-options"]).toBe("nosniff");

    const badJsonRes = await request(app)
      .post("/api/v1/orgs")
      .set("Authorization", "Bearer tok-alice")
      .set("Content-Type", "application/json")
      .send("{not valid json");
    expect(badJsonRes.status).toBe(400);
    expect(badJsonRes.body.code).toBe("INVALID_JSON");
  });
});
