import fs from "node:fs";
import path from "node:path";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { createApp } from "../../src/index";

const BACKEND_ROOT = path.resolve(__dirname, "..", "..");
const REPO_ROOT = path.resolve(BACKEND_ROOT, "..");
const SWAGGER_FILE = path.join(BACKEND_ROOT, "swagger.yaml");
const API_PREFIX = "/api/v1";
const HTTP_METHODS = ["get", "post", "put", "patch", "delete"] as const;
const PUBLIC_OPERATIONS = [
  "GET /health",
  "POST /auth/register",
  "POST /auth/login",
  "POST /auth/logout",
  "POST /auth/forgot-password",
  "POST /auth/reset-password",
  "POST /auth/resend-confirmation",
];
const REFRESH_OPERATION = "POST /auth/refresh";
const ROLE_VALUES = new Set([
  "org_admin",
  "security_lead",
  "contributor",
  "auditor",
  "any_member",
  "any_authenticated",
  "none",
]);
const ROUTE_GROUPS = [
  "auth",
  "orgs",
  "domains",
  "assets",
  "scanner",
  "evidence",
  "frameworks",
  "assessments",
  "auditor",
  "poam",
  "dashboard",
];

interface ExpressLayer {
  name: string;
  route?: { path: string; methods: Record<string, boolean> };
  handle: { stack?: ExpressLayer[] };
  regexp: RegExp & { fast_slash?: boolean };
  keys: Array<{ name: string | number }>;
}

type Json = Record<string, unknown>;

// Express 4 keeps the mount path of a router only as a regular expression; this rebuilds it.
export function mountPathOf(layer: ExpressLayer): string {
  if (layer.regexp.fast_slash) return "";
  let source = layer.regexp.source
    .replace(/^\^/, "")
    .replace(/\\\/\?\(\?=\\\/\|\$\)$/, "");
  let index = 0;
  source = source.replace(/\(\?:\\\/\(\[\^\/\]\+\?\)\)/g, () => `\\/:${layer.keys[index++].name}`);
  const unescaped = source.replace(/\\(.)/g, "$1");
  if (/[()[\]*+?^$|{}]/.test(unescaped)) {
    throw new Error(`Cannot rebuild mount path from ${layer.regexp.source}`);
  }
  return unescaped;
}

export function collectRoutes(stack: ExpressLayer[], prefix = ""): string[] {
  const found: string[] = [];
  for (const layer of stack) {
    if (layer.route) {
      const routePath = layer.route.path === "/" ? "" : layer.route.path;
      for (const [method, enabled] of Object.entries(layer.route.methods)) {
        if (enabled) found.push(`${method.toUpperCase()} ${prefix}${routePath}`);
      }
    } else if (layer.name === "router" && layer.handle.stack) {
      found.push(...collectRoutes(layer.handle.stack, prefix + mountPathOf(layer)));
    }
  }
  return found;
}

function toOpenApiPath(expressPath: string): string {
  return expressPath.replace(/:([A-Za-z0-9_]+)/g, "{$1}");
}

function loadSpec(): Json {
  return parse(fs.readFileSync(SWAGGER_FILE, "utf8")) as Json;
}

function actualRoutes(): string[] {
  const app = createApp() as unknown as { _router: { stack: ExpressLayer[] } };
  return collectRoutes(app._router.stack)
    .map((entry) => {
      const [method, fullPath] = entry.split(" ");
      expect(fullPath.startsWith(API_PREFIX)).toBe(true);
      return `${method} ${toOpenApiPath(fullPath.slice(API_PREFIX.length)) || "/"}`;
    })
    .sort();
}

function documentedOperations(spec: Json): string[] {
  const paths = spec.paths as Record<string, Json>;
  const found: string[] = [];
  for (const [p, item] of Object.entries(paths)) {
    for (const method of HTTP_METHODS) {
      if (item[method]) found.push(`${method.toUpperCase()} ${p}`);
    }
  }
  return found.sort();
}

export function compareRoutes(actual: string[], documented: string[]) {
  return {
    missingFromSpec: actual.filter((r) => !documented.includes(r)),
    extraInSpec: documented.filter((r) => !actual.includes(r)),
  };
}

function operationsOf(spec: Json): Array<{ key: string; op: Json; item: Json }> {
  const paths = spec.paths as Record<string, Json>;
  const ops: Array<{ key: string; op: Json; item: Json }> = [];
  for (const [p, item] of Object.entries(paths)) {
    for (const method of HTTP_METHODS) {
      if (item[method]) ops.push({ key: `${method.toUpperCase()} ${p}`, op: item[method] as Json, item });
    }
  }
  return ops;
}

function collectRefs(node: unknown, found: string[] = []): string[] {
  if (Array.isArray(node)) {
    node.forEach((child) => collectRefs(child, found));
  } else if (node && typeof node === "object") {
    for (const [key, value] of Object.entries(node)) {
      if (key === "$ref" && typeof value === "string") found.push(value);
      else collectRefs(value, found);
    }
  }
  return found;
}

function resolveRef(spec: Json, ref: string): unknown {
  if (!ref.startsWith("#/")) return undefined;
  return ref
    .slice(2)
    .split("/")
    .map((part) => part.replace(/~1/g, "/").replace(/~0/g, "~"))
    .reduce<unknown>(
      (acc, part) => (acc && typeof acc === "object" ? (acc as Json)[part] : undefined),
      spec
    );
}

function resolveObject(spec: Json, value: unknown): Json {
  const obj = value as Json;
  return typeof obj?.$ref === "string" ? (resolveRef(spec, obj.$ref) as Json) : obj;
}

function declaredPathParams(spec: Json, item: Json, op: Json): string[] {
  const params = [...((item.parameters as unknown[]) ?? []), ...((op.parameters as unknown[]) ?? [])];
  return params
    .map((p) => resolveObject(spec, p))
    .filter((p) => p.in === "path")
    .map((p) => {
      expect(p.required, `path parameter ${String(p.name)} must be required`).toBe(true);
      return String(p.name);
    });
}

describe("swagger.yaml documents the real API", () => {
  const spec = loadSpec();

  it("matches the mounted Express routes in both directions (method and path)", () => {
    const { missingFromSpec, extraInSpec } = compareRoutes(actualRoutes(), documentedOperations(spec));
    expect(missingFromSpec, "routes missing from swagger.yaml").toEqual([]);
    expect(extraInSpec, "swagger.yaml operations without a route").toEqual([]);
  });

  it("serves the documented paths below the /api/v1 server URL", () => {
    const servers = spec.servers as Array<{ url: string }>;
    expect(servers.length).toBeGreaterThan(0);
    for (const server of servers) {
      expect(new URL(server.url, "http://localhost").pathname).toBe(API_PREFIX);
    }
  });

  it("covers every route group", () => {
    const paths = Object.keys(spec.paths as Json).join("\n");
    for (const group of ROUTE_GROUPS) {
      expect(paths, `route group ${group}`).toMatch(new RegExp(`/${group}\\b`));
    }
  });

  it("resolves every $ref", () => {
    const refs = collectRefs(spec);
    expect(refs.length).toBeGreaterThan(0);
    const broken = refs.filter((ref) => resolveRef(spec, ref) === undefined);
    expect(broken).toEqual([]);
  });

  it("gives every operation at least one 2xx response", () => {
    const without = operationsOf(spec)
      .filter(({ op }) => !Object.keys((op.responses as Json) ?? {}).some((code) => /^2\d\d$/.test(code)))
      .map(({ key }) => key);
    expect(without).toEqual([]);
  });

  it("declares every path parameter, and only those", () => {
    for (const { key, op, item } of operationsOf(spec)) {
      const inPath = [...key.split(" ")[1].matchAll(/\{([^}]+)\}/g)].map((m) => m[1]).sort();
      const declared = declaredPathParams(spec, item, op).sort();
      expect(declared, `path parameters of ${key}`).toEqual(inPath);
    }
  });

  it("uses the two auth cookies and marks exactly the public operations as open", () => {
    const schemes = (spec.components as Json).securitySchemes as Record<string, Json>;
    expect(schemes.CookieAuth).toMatchObject({ type: "apiKey", in: "cookie", name: "assetra_access" });
    expect(schemes.RefreshCookie).toMatchObject({ type: "apiKey", in: "cookie", name: "assetra_refresh" });

    const open = operationsOf(spec)
      .filter(({ op }) => Array.isArray(op.security) && (op.security as unknown[]).length === 0)
      .map(({ key }) => key)
      .sort();
    expect(open).toEqual([...PUBLIC_OPERATIONS].sort());

    const secured = operationsOf(spec).filter(({ key }) => !PUBLIC_OPERATIONS.includes(key));
    for (const { key, op } of secured) {
      const effective = (op.security ?? spec.security) as Array<Json>;
      const scheme = key === REFRESH_OPERATION ? "RefreshCookie" : "CookieAuth";
      expect(JSON.stringify(effective), `security of ${key}`).toContain(scheme);
      expect(Object.keys(op.responses as Json), `401 on ${key}`).toContain("401");
    }
  });

  it("names the required roles of every operation", () => {
    for (const { key, op } of operationsOf(spec)) {
      const roles = op["x-roles"] as string[] | undefined;
      expect(Array.isArray(roles) && roles.length > 0, `x-roles on ${key}`).toBe(true);
      for (const role of roles ?? []) expect(ROLE_VALUES.has(role), `${role} on ${key}`).toBe(true);
    }
  });

  it("answers 401 without a login on every documented secured operation", async () => {
    const app = createApp();
    const id = "11111111-1111-4111-8111-111111111111";
    for (const { key } of operationsOf(spec).filter(({ key: k }) => !PUBLIC_OPERATIONS.includes(k))) {
      const [method, p] = key.split(" ");
      const url = `${API_PREFIX}${p.replace(/\{[^}]+\}/g, (m) => (m === "{code}" ? "nist_csf_2" : m === "{token}" ? "abc" : id))}`;
      const res = await (request(app) as unknown as Record<string, (u: string) => request.Test>)[
        method.toLowerCase()
      ](url);
      expect(res.status, `${key} without a cookie`).toBe(401);
      expect(res.body.code, `${key} error code`).toBe("UNAUTHORIZED");
    }
  });

  it("uses the Assetra name and never the legacy brand", () => {
    const raw = fs.readFileSync(SWAGGER_FILE, "utf8");
    expect(raw).not.toMatch(/cyberrisk/i);
    expect(raw).not.toContain("BearerAuth");
    expect((spec.info as Json).title).toMatch(/Assetra/);
  });
});

describe("parity check catches drift", () => {
  const actual = actualRoutes();

  it("fails when a documented path is removed", () => {
    const documented = documentedOperations(loadSpec()).filter((r) => r !== "POST /orgs/{orgId}/poam/generate");
    expect(compareRoutes(actual, documented).missingFromSpec).toEqual(["POST /orgs/{orgId}/poam/generate"]);
  });

  it("fails when a path that has no route is added", () => {
    const documented = [...documentedOperations(loadSpec()), "GET /orgs/{orgId}/fake"];
    expect(compareRoutes(actual, documented).extraInSpec).toEqual(["GET /orgs/{orgId}/fake"]);
  });

  it("fails when a path parameter is renamed", () => {
    const documented = documentedOperations(loadSpec()).map((r) =>
      r === "PATCH /orgs/{orgId}/poam/{poamId}" ? "PATCH /orgs/{orgId}/poam/{id}" : r
    );
    const drift = compareRoutes(actual, documented);
    expect(drift.missingFromSpec).toEqual(["PATCH /orgs/{orgId}/poam/{poamId}"]);
    expect(drift.extraInSpec).toEqual(["PATCH /orgs/{orgId}/poam/{id}"]);
  });

  it("lists mounted routers with their path parameters", () => {
    expect(actual).toContain("POST /orgs/{orgId}/domains/{domainId}/verify");
    expect(actual).toContain("DELETE /orgs/{orgId}/assessments/{id}/controls/{controlId}/evidence/{evidenceId}");
    expect(actual).toContain("GET /health");
  });

  it("keeps the repository docs free of the legacy brand", () => {
    const readme = fs.readFileSync(path.join(REPO_ROOT, "README.md"), "utf8");
    expect(readme).not.toMatch(/cyberrisk/i);
    expect(readme).toMatch(/Assetra/);
  });
});
