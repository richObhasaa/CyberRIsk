import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AppError, errorHandler } from "../../src/middleware/errorHandler";
import { validate } from "../../src/middleware/validate";

function createApp() {
  const app = express();
  app.use(express.json());
  return app;
}

describe("validate middleware", () => {
  it("rejects invalid body with 422 and structured details", async () => {
    const app = createApp();
    app.post(
      "/items",
      validate({
        body: z.object({
          name: z.string().min(2),
          count: z.number().int().positive(),
        }),
      }),
      (req, res) => {
        res.json({ success: true, data: req.body });
      }
    );

    const res = await request(app)
      .post("/items")
      .send({ name: "a", count: -1 });

    expect(res.status).toBe(422);
    expect(res.body.success).toBe(false);
    expect(res.body.code).toBe("VALIDATION_ERROR");
    expect(res.body.message).toBe("Validation failed");
    expect(Array.isArray(res.body.details)).toBe(true);
    expect(res.body.details).toHaveLength(2);
    expect(res.body.details).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ source: "body", path: ["name"] }),
        expect.objectContaining({ source: "body", path: ["count"] }),
      ])
    );
  });

  it("rejects invalid params and query with 422 and structured details", async () => {
    const app = createApp();
    app.get(
      "/orgs/:orgId/assets",
      validate({
        params: z.object({ orgId: z.string().uuid() }),
        query: z.object({ page: z.coerce.number().int().min(1) }),
      }),
      (req, res) => {
        res.json({ success: true, params: req.params, query: req.query });
      }
    );

    const res = await request(app).get("/orgs/not-a-uuid/assets?page=0");

    expect(res.status).toBe(422);
    expect(res.body).toMatchObject({
      success: false,
      code: "VALIDATION_ERROR",
      message: "Validation failed",
    });
    expect(res.body.details).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ source: "params", path: ["orgId"] }),
        expect.objectContaining({ source: "query", path: ["page"] }),
      ])
    );
  });

  it("passes coerced and typed body, params, and query values on valid input", async () => {
    const app = createApp();
    app.post(
      "/orgs/:orgId/items",
      validate({
        params: z.object({ orgId: z.coerce.number().int().positive() }),
        query: z.object({ limit: z.coerce.number().int().default(20) }),
        body: z.object({
          name: z.string().trim().min(1),
          active: z.boolean().default(true),
        }),
      }),
      (req, res) => {
        res.json({
          params: req.params,
          query: req.query,
          body: req.body,
        });
      }
    );

    const res = await request(app)
      .post("/orgs/42/items?limit=15")
      .send({ name: "  Assetra Scanner  " });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      params: { orgId: 42 },
      query: { limit: 15 },
      body: { name: "Assetra Scanner", active: true },
    });
  });
});

describe("errorHandler middleware", () => {
  it("formats AppError with statusCode, code, message, and details", async () => {
    const app = createApp();
    app.get("/conflict", (_req, _res, next) => {
      next(
        new AppError(409, "CONFLICT", "Resource already exists", {
          field: "slug",
        })
      );
    });
    app.use(errorHandler);

    const res = await request(app).get("/conflict");

    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      success: false,
      code: "CONFLICT",
      message: "Resource already exists",
      details: { field: "slug" },
    });
  });

  it("omits details field on AppError when details is undefined", async () => {
    const app = createApp();
    app.get("/missing", (_req, _res, next) => {
      next(new AppError(404, "NOT_FOUND", "Asset not found"));
    });
    app.use(errorHandler);

    const res = await request(app).get("/missing");

    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      success: false,
      code: "NOT_FOUND",
      message: "Asset not found",
    });
    expect("details" in res.body).toBe(false);
  });

  it("returns generic 500 INTERNAL_ERROR for unknown Error without leaking message or stack", async () => {
    const app = createApp();
    app.get("/boom", (_req, _res, next) => {
      next(new Error("SUPER_SECRET_DB_PASSWORD_LEAK"));
    });
    app.use(errorHandler);

    const res = await request(app).get("/boom");

    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      success: false,
      code: "INTERNAL_ERROR",
      message: "Internal server error",
    });
    const raw = JSON.stringify(res.body);
    expect(raw).not.toContain("SUPER_SECRET_DB_PASSWORD_LEAK");
    expect(raw).not.toContain("stack");
    expect(raw).not.toContain("middleware.test.ts");
  });
});
