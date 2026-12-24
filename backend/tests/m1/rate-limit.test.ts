import cookieParser from "cookie-parser";
import express, { type Request } from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import {
  API_LIMIT_PER_ADDRESS,
  API_LIMIT_PER_TOKEN,
  apiRateKey,
  apiRateLimit,
  buildApiRateLimiter,
  buildEmailRateLimiter,
  buildRefreshRateLimiter,
  buildScanRateLimiter,
  emailRateKey,
  refreshRateKey,
  scanRateKey,
} from "../../src/middleware/rateLimit";

function fakeReq(parts: {
  ip?: string;
  cookies?: Record<string, string>;
  authorization?: string;
  body?: unknown;
  orgId?: string;
}): Request {
  return {
    ip: parts.ip ?? "10.0.0.1",
    cookies: parts.cookies ?? {},
    headers: parts.authorization ? { authorization: parts.authorization } : {},
    body: parts.body,
    orgMembership: parts.orgId
      ? { organizationId: parts.orgId, role: "contributor", audienceTag: null }
      : undefined,
  } as unknown as Request;
}

describe("rate limit keys", () => {
  it("keys the general limiter on the access token, from the cookie or the bearer header", () => {
    const a = fakeReq({ cookies: { assetra_access: "token-a" }, ip: "10.0.0.1" });
    const sameTokenOtherAddress = fakeReq({ cookies: { assetra_access: "token-a" }, ip: "10.0.0.2" });
    const bearer = fakeReq({ authorization: "Bearer token-a" });
    const b = fakeReq({ cookies: { assetra_access: "token-b" } });
    expect(apiRateKey(a)).toBe(apiRateKey(sameTokenOtherAddress));
    expect(apiRateKey(a)).toBe(apiRateKey(bearer));
    expect(apiRateKey(a)).not.toBe(apiRateKey(b));
    expect(apiRateLimit(a)).toBe(API_LIMIT_PER_TOKEN);
    expect(API_LIMIT_PER_TOKEN).toBe(1000);
  });

  it("shares one bucket per address, with the higher limit, when there is no token", () => {
    const one = fakeReq({ ip: "10.0.0.1" });
    const two = fakeReq({ ip: "10.0.0.1" });
    const other = fakeReq({ ip: "10.0.0.2" });
    expect(apiRateKey(one)).toBe(apiRateKey(two));
    expect(apiRateKey(one)).not.toBe(apiRateKey(other));
    expect(apiRateLimit(one)).toBe(API_LIMIT_PER_ADDRESS);
    expect(API_LIMIT_PER_ADDRESS).toBe(3000);
  });

  it("keys login on the lower-cased trimmed email and falls back to the address", () => {
    const a = fakeReq({ body: { email: "  Ana@Example.com " }, ip: "10.0.0.1" });
    const b = fakeReq({ body: { email: "ana@example.com" }, ip: "10.0.0.9" });
    const other = fakeReq({ body: { email: "bob@example.com" }, ip: "10.0.0.1" });
    expect(emailRateKey("login", a)).toBe(emailRateKey("login", b));
    expect(emailRateKey("login", a)).not.toBe(emailRateKey("login", other));
    expect(emailRateKey("login", a)).not.toBe(emailRateKey("register", a));

    const noBody = fakeReq({ ip: "10.0.0.1" });
    const notString = fakeReq({ body: { email: { $ne: "" } }, ip: "10.0.0.1" });
    const empty = fakeReq({ body: { email: "   " }, ip: "10.0.0.1" });
    expect(emailRateKey("login", notString)).toBe(emailRateKey("login", noBody));
    expect(emailRateKey("login", empty)).toBe(emailRateKey("login", noBody));
  });

  it("keys refresh on the refresh cookie and the scan limiter on the organization", () => {
    const a = fakeReq({ cookies: { assetra_refresh: "r1" }, ip: "10.0.0.1" });
    const b = fakeReq({ cookies: { assetra_refresh: "r1" }, ip: "10.0.0.2" });
    const c = fakeReq({ cookies: { assetra_refresh: "r2" } });
    expect(refreshRateKey(a)).toBe(refreshRateKey(b));
    expect(refreshRateKey(a)).not.toBe(refreshRateKey(c));

    const org1 = fakeReq({ orgId: "org-1", ip: "10.0.0.1" });
    const org1Again = fakeReq({ orgId: "org-1", ip: "10.0.0.2" });
    const org2 = fakeReq({ orgId: "org-2", ip: "10.0.0.1" });
    expect(scanRateKey(org1)).toBe(scanRateKey(org1Again));
    expect(scanRateKey(org1)).not.toBe(scanRateKey(org2));
  });

  it("never puts a raw token or email in a key", () => {
    const keys = [
      apiRateKey(fakeReq({ cookies: { assetra_access: "super-secret-token" } })),
      refreshRateKey(fakeReq({ cookies: { assetra_refresh: "super-secret-refresh" } })),
      emailRateKey("login", fakeReq({ body: { email: "ana@example.com" } })),
    ];
    for (const key of keys) {
      expect(key).not.toContain("super-secret");
      expect(key).not.toContain("ana@example.com");
    }
  });
});

describe("rate limiters end to end", () => {
  const live = { skip: () => false };

  function appWith(build: () => express.RequestHandler, tweak?: express.RequestHandler) {
    const app = express();
    app.use(express.json());
    app.use(cookieParser());
    if (tweak) app.use(tweak);
    app.post("/x", build(), (_req, res) => {
      res.json({ ok: true });
    });
    return app;
  }

  it("locks one email out without touching other users that share the address", async () => {
    const app = appWith(() => buildEmailRateLimiter("login", live));
    for (let i = 0; i < 10; i++) {
      const res = await request(app).post("/x").send({ email: "Ana@example.com" });
      expect(res.status).toBe(200);
    }
    const blocked = await request(app).post("/x").send({ email: " ana@example.com" });
    expect(blocked.status).toBe(429);
    expect(blocked.body.code).toBe("RATE_LIMITED");

    const other = await request(app).post("/x").send({ email: "bob@example.com" });
    expect(other.status).toBe(200);
  });

  it("limits the general bucket per token, not per address", async () => {
    const app = appWith(() => buildApiRateLimiter({ ...live, limit: () => 3 }));
    for (let i = 0; i < 3; i++) {
      expect((await request(app).post("/x").set("Cookie", "assetra_access=tok-1")).status).toBe(200);
    }
    expect((await request(app).post("/x").set("Cookie", "assetra_access=tok-1")).status).toBe(429);
    expect((await request(app).post("/x").set("Cookie", "assetra_access=tok-2")).status).toBe(200);
  });

  it("limits refresh per refresh cookie", async () => {
    const app = appWith(() => buildRefreshRateLimiter({ ...live, limit: 2 }));
    for (let i = 0; i < 2; i++) {
      expect((await request(app).post("/x").set("Cookie", "assetra_refresh=r1")).status).toBe(200);
    }
    expect((await request(app).post("/x").set("Cookie", "assetra_refresh=r1")).status).toBe(429);
    expect((await request(app).post("/x").set("Cookie", "assetra_refresh=r2")).status).toBe(200);
  });

  it("counts scans per organization once the member check has set it", async () => {
    let org = "org-1";
    const app = appWith(
      () => buildScanRateLimiter({ ...live, limit: 2 }),
      (req, _res, next) => {
        req.orgMembership = { organizationId: org, role: "contributor", audienceTag: null };
        next();
      }
    );
    expect((await request(app).post("/x")).status).toBe(200);
    expect((await request(app).post("/x")).status).toBe(200);
    expect((await request(app).post("/x")).status).toBe(429);
    org = "org-2";
    expect((await request(app).post("/x")).status).toBe(200);
  });
});
