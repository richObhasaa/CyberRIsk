// Environment defaults MUST be set before any backend module is loaded.
const E2E_PORT = Number(process.env.E2E_PORT || 4100);
process.env.NODE_ENV = "test";
process.env.APP_ORIGIN = process.env.APP_ORIGIN ?? "http://127.0.0.1:3000";
process.env.PORT = String(E2E_PORT);

import { randomBytes, randomUUID } from "node:crypto";
import Module from "node:module";
import path from "node:path";
import express from "express";
import type { NormalizedFinding } from "../../src/modules/scanner/controlMap";
import type {
  ScanExecutionResult,
  ScanProfile,
} from "../../src/modules/scanner/scanner.service";
import {
  closeDatabase,
  from as pgFrom,
  initDatabase,
  resetDatabase,
} from "./pg-adapter";

// Note: `import type` statements above are erased at runtime and do not load backend modules.

interface MockUserRecord {
  id: string;
  email: string;
  password: string;
  user_metadata: Record<string, unknown>;
  app_metadata: Record<string, unknown>;
  aud: string;
  role: string;
  created_at: string;
}

interface PublicMockUser {
  id: string;
  email: string;
  user_metadata: Record<string, unknown>;
  app_metadata: Record<string, unknown>;
  aud: string;
  role: string;
  created_at: string;
}

const usersById = new Map<string, MockUserRecord>();
const usersByEmail = new Map<string, MockUserRecord>();
const sessionsByAccessToken = new Map<string, string>();
const sessionsByRefreshToken = new Map<
  string,
  { userId: string; accessToken: string }
>();
const storedFiles = new Map<string, Buffer>();

let healthStatus: 200 | 503 = 200;

function resetInMemoryState(): void {
  usersById.clear();
  usersByEmail.clear();
  sessionsByAccessToken.clear();
  sessionsByRefreshToken.clear();
  storedFiles.clear();
  healthStatus = 200;
}

function toPublicUser(user: MockUserRecord): PublicMockUser {
  return {
    id: user.id,
    email: user.email,
    user_metadata: { ...user.user_metadata },
    app_metadata: { ...user.app_metadata },
    aud: user.aud,
    role: user.role,
    created_at: user.created_at,
  };
}

function issueSession(user: MockUserRecord) {
  const accessToken = `e2e_access_${randomBytes(24).toString("base64url")}`;
  const refreshToken = `e2e_refresh_${randomBytes(24).toString("base64url")}`;
  sessionsByAccessToken.set(accessToken, user.id);
  sessionsByRefreshToken.set(refreshToken, {
    userId: user.id,
    accessToken,
  });

  return {
    user: toPublicUser(user),
    session: {
      access_token: accessToken,
      refresh_token: refreshToken,
      token_type: "bearer",
      expires_in: 3600,
      user: toPublicUser(user),
    },
  };
}

function revokeUserSessions(
  userId: string,
  exceptAccessToken?: string
): void {
  for (const [token, ownerId] of sessionsByAccessToken.entries()) {
    if (ownerId === userId && token !== exceptAccessToken) {
      sessionsByAccessToken.delete(token);
    }
  }
  for (const [refresh, entry] of sessionsByRefreshToken.entries()) {
    if (entry.userId === userId && entry.accessToken !== exceptAccessToken) {
      sessionsByRefreshToken.delete(refresh);
    }
  }
}

function revokeSingleAccessToken(accessToken: string): void {
  sessionsByAccessToken.delete(accessToken);
  for (const [refresh, entry] of sessionsByRefreshToken.entries()) {
    if (entry.accessToken === accessToken) {
      sessionsByRefreshToken.delete(refresh);
    }
  }
}

function storageKey(bucket: string, objectPath: string): string {
  return `${bucket}:${objectPath}`;
}

const supabaseAdminMock = {
  from: pgFrom,
  auth: {
    async getUser(token: string) {
      const userId = sessionsByAccessToken.get(token);
      if (!userId) {
        return {
          data: { user: null },
          error: { message: "Invalid or expired token", status: 401 },
        };
      }
      const user = usersById.get(userId);
      if (!user) {
        return {
          data: { user: null },
          error: { message: "User not found", status: 401 },
        };
      }
      return { data: { user: toPublicUser(user) }, error: null };
    },
    admin: {
      async getUserById(id: string) {
        const user = usersById.get(id);
        if (!user) {
          return {
            data: { user: null },
            error: { message: "User not found", status: 404 },
          };
        }
        return { data: { user: toPublicUser(user) }, error: null };
      },
      async updateUserById(
        id: string,
        attributes: { password?: string; user_metadata?: Record<string, unknown> }
      ) {
        const user = usersById.get(id);
        if (!user) {
          return {
            data: { user: null },
            error: { message: "User not found", status: 404 },
          };
        }
        if (typeof attributes.password === "string") {
          user.password = attributes.password;
        }
        if (attributes.user_metadata) {
          user.user_metadata = {
            ...user.user_metadata,
            ...attributes.user_metadata,
          };
        }
        return { data: { user: toPublicUser(user) }, error: null };
      },
      async signOut(token: string, scope: "global" | "local" | "others" = "global") {
        const userId = sessionsByAccessToken.get(token);
        if (!userId) {
          return { data: null, error: null };
        }
        if (scope === "local") {
          revokeSingleAccessToken(token);
        } else if (scope === "others") {
          revokeUserSessions(userId, token);
        } else {
          revokeUserSessions(userId);
        }
        return { data: null, error: null };
      },
    },
  },
  storage: {
    from(bucket: string) {
      return {
        async upload(
          objectPath: string,
          fileBody: Buffer | Uint8Array | ArrayBuffer | string,
          options?: { upsert?: boolean }
        ) {
          const key = storageKey(bucket, objectPath);
          if (!options?.upsert && storedFiles.has(key)) {
            return {
              data: null,
              error: { message: "The resource already exists", statusCode: "409" },
            };
          }
          const buffer = Buffer.isBuffer(fileBody)
            ? fileBody
            : fileBody instanceof ArrayBuffer
              ? Buffer.from(fileBody)
              : Buffer.from(fileBody);
          storedFiles.set(key, buffer);
          return { data: { path: objectPath }, error: null };
        },
        async remove(paths: string[]) {
          for (const objectPath of paths) {
            storedFiles.delete(storageKey(bucket, objectPath));
          }
          return {
            data: paths.map((p) => ({ name: p })),
            error: null,
          };
        },
        async createSignedUrl(objectPath: string, _expiresIn: number) {
          const key = storageKey(bucket, objectPath);
          if (!storedFiles.has(key)) {
            return {
              data: null,
              error: { message: "Object not found", statusCode: "404" },
            };
          }
          const signedUrl = `http://127.0.0.1:${E2E_PORT}/__e2e/storage/${encodeURIComponent(bucket)}/${objectPath
            .split("/")
            .map(encodeURIComponent)
            .join("/")}`;
          return { data: { signedUrl }, error: null };
        },
      };
    },
  },
};

function createSupabaseUserClientMock() {
  return {
    auth: {
      async signUp(credentials: {
        email: string;
        password: string;
        options?: { data?: Record<string, unknown> };
      }) {
        const email = credentials.email.trim().toLowerCase();
        if (usersByEmail.has(email)) {
          return {
            data: { user: null, session: null },
            error: { message: "User already registered", status: 400 },
          };
        }
        const user: MockUserRecord = {
          id: randomUUID(),
          email,
          password: credentials.password,
          user_metadata: { ...(credentials.options?.data ?? {}) },
          app_metadata: { provider: "email", providers: ["email"] },
          aud: "authenticated",
          role: "authenticated",
          created_at: new Date().toISOString(),
        };
        usersById.set(user.id, user);
        usersByEmail.set(email, user);
        return { data: issueSession(user), error: null };
      },

      async signInWithPassword(credentials: {
        email: string;
        password: string;
      }) {
        const email = credentials.email.trim().toLowerCase();
        const user = usersByEmail.get(email);
        if (!user || user.password !== credentials.password) {
          return {
            data: { user: null, session: null },
            error: { message: "Invalid login credentials", status: 400 },
          };
        }
        return { data: issueSession(user), error: null };
      },

      async refreshSession(params: { refresh_token: string }) {
        const entry = sessionsByRefreshToken.get(params.refresh_token);
        if (!entry) {
          return {
            data: { user: null, session: null },
            error: { message: "Invalid refresh token", status: 401 },
          };
        }
        const user = usersById.get(entry.userId);
        if (!user) {
          return {
            data: { user: null, session: null },
            error: { message: "User not found", status: 401 },
          };
        }
        sessionsByRefreshToken.delete(params.refresh_token);
        sessionsByAccessToken.delete(entry.accessToken);
        return { data: issueSession(user), error: null };
      },

      async resetPasswordForEmail(
        _email: string,
        _options?: { redirectTo?: string }
      ) {
        return { data: {}, error: null };
      },

      async verifyOtp(_params: { token_hash: string; type: string }) {
        return {
          data: { user: null, session: null },
          error: { message: "Invalid or expired token", status: 401 },
        };
      },

      async resend(_params: { type: string; email: string }) {
        return { data: { messageId: null }, error: null };
      },
    },
  };
}

const supabaseModuleMock = {
  SUPABASE_URL: process.env.SUPABASE_URL ?? "http://localhost:54321",
  supabaseAdmin: supabaseAdminMock,
  supabase: supabaseAdminMock,
  createSupabaseUserClient: createSupabaseUserClientMock,
};

function normalizeModulePath(filePath: string): string {
  const withoutExt = path
    .resolve(filePath)
    .replace(/\.(ts|tsx|js|cjs|mjs)$/i, "")
    .replace(/\\/g, "/");
  return process.platform === "win32" ? withoutExt.toLowerCase() : withoutExt;
}

const SUPABASE_TARGET = normalizeModulePath(
  path.resolve(__dirname, "../../src/db/supabase")
);
const SCANNER_TARGET = normalizeModulePath(
  path.resolve(__dirname, "../../src/modules/scanner/scanner.service")
);
const CONTROL_MAP_PATH = path.resolve(
  __dirname,
  "../../src/modules/scanner/controlMap"
);

// Load createFinding from the real controlMap module.
const { createFinding } = require(CONTROL_MAP_PATH) as {
  createFinding: (
    findingType: string,
    severity: "critical" | "high" | "medium" | "low",
    description: string,
    evidenceDetail?: Record<string, unknown>
  ) => NormalizedFinding;
};

const scannerModuleMock = {
  async runPassiveScan(input: {
    targetUrl: string;
    profile: ScanProfile;
  }): Promise<ScanExecutionResult> {
    const targetUrl = new URL(input.targetUrl).href;
    const findings: NormalizedFinding[] = [
      createFinding(
        "NO_HTTPS_REDIRECT",
        "high",
        "HTTP endpoint did not permanently redirect to HTTPS.",
        { probedUrl: targetUrl }
      ),
      createFinding(
        "CSP_MISSING",
        "medium",
        "Response is missing a Content-Security-Policy header.",
        {}
      ),
    ];

    return {
      targetUrl,
      resolvedIp: "203.0.113.9",
      scanProfile: input.profile,
      score: 62,
      summaryCounts: { critical: 0, high: 1, medium: 1, low: 0 },
      observations: {
        http: {
          finalUrl: targetUrl,
          statusCode: 200,
          hops: [targetUrl],
        },
        tls: {
          available: true,
          protocol: "TLSv1.3",
          authorized: true,
          daysRemaining: 90,
        },
        redirect: {
          finalUrl: targetUrl,
          hops: [],
          httpProbedUrl: targetUrl,
        },
        dns: {
          resolved: true,
          answered: { txt: true, dmarc: true, caa: true },
        },
        ...(input.profile === "passive_plus_ports" ? { openPorts: [] } : {}),
      },
      findings,
      scannedAt: new Date().toISOString(),
    };
  },
};

type ModuleInternal = typeof Module & {
  _load: (request: string, parent: NodeModule | null, isMain: boolean) => unknown;
  _resolveFilename: (
    request: string,
    parent: NodeModule | null,
    isMain: boolean
  ) => string;
};

const moduleInternal = Module as ModuleInternal;
const originalLoad = moduleInternal._load.bind(Module);

moduleInternal._load = function patchedLoad(
  request: string,
  parent: NodeModule | null,
  isMain: boolean
) {
  if (parent && (request.startsWith(".") || path.isAbsolute(request))) {
    try {
      const resolved = normalizeModulePath(
        moduleInternal._resolveFilename(request, parent, isMain)
      );
      if (resolved === SUPABASE_TARGET) {
        return supabaseModuleMock;
      }
      if (resolved === SCANNER_TARGET) {
        return scannerModuleMock;
      }
    } catch {
      // Defer resolution errors to the original loader.
    }
  }
  return originalLoad(request, parent, isMain);
};

// Load createApp ONLY after env defaults and Module._load hooks are installed.
const { createApp } = require(path.resolve(__dirname, "../../src/index")) as {
  createApp: () => express.Express;
};

async function start(): Promise<void> {
  await initDatabase();

  const outerApp = express();
  outerApp.use("/__e2e", express.json());

  outerApp.post("/__e2e/reset", async (_req, res) => {
    try {
      resetInMemoryState();
      await resetDatabase();
      res.status(200).json({ success: true });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(500).json({ success: false, message });
    }
  });

  outerApp.post("/__e2e/health-mode", (req, res) => {
    const status = (req.body as { status?: unknown } | undefined)?.status;
    if (status !== 200 && status !== 503) {
      res.status(400).json({
        success: false,
        message: "status must be 200 or 503",
      });
      return;
    }
    healthStatus = status;
    res.status(200).json({ success: true, healthStatus });
  });

  outerApp.get("/api/v1/health", (_req, res, next) => {
    if (healthStatus === 503) {
      res.status(503).json({ success: false, status: "starting" });
      return;
    }
    next();
  });

  outerApp.use("/__e2e/storage", (req, res, next) => {
    if (req.method !== "GET") {
      next();
      return;
    }
    const trimmed = req.path.replace(/^\/+/, "");
    const slashIdx = trimmed.indexOf("/");
    if (slashIdx <= 0 || slashIdx === trimmed.length - 1) {
      res.status(404).json({ success: false, message: "Object not found" });
      return;
    }
    let bucket: string;
    let objectPath: string;
    try {
      bucket = decodeURIComponent(trimmed.slice(0, slashIdx));
      objectPath = trimmed
        .slice(slashIdx + 1)
        .split("/")
        .map(decodeURIComponent)
        .join("/");
    } catch {
      res.status(400).json({ success: false, message: "Invalid storage path" });
      return;
    }
    const buf = storedFiles.get(storageKey(bucket, objectPath));
    if (!buf) {
      res.status(404).json({ success: false, message: "Object not found" });
      return;
    }
    res.status(200).send(buf);
  });

  outerApp.use(createApp());

  const server = outerApp.listen(E2E_PORT, "127.0.0.1", () => {
    console.log(`E2E_SERVER_READY http://127.0.0.1:${E2E_PORT}`);
  });

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    server.close(async () => {
      try {
        await closeDatabase();
      } finally {
        process.exit(0);
      }
    });
    // Safety fallback if a keep-alive socket stalls close().
    setTimeout(async () => {
      try {
        await closeDatabase();
      } finally {
        process.exit(0);
      }
    }, 3000).unref();
  };

  process.on("SIGINT", () => {
    void shutdown();
  });
  process.on("SIGTERM", () => {
    void shutdown();
  });
}

void start().catch((err) => {
  console.error("Failed to start E2E harness server:", err);
  process.exit(1);
});
