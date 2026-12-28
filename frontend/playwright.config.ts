import fs from "node:fs";
import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

const E2E_BACKEND_URL = "http://127.0.0.1:4100";
const routesManifestPath = path.resolve(__dirname, ".next/routes-manifest.json");

interface ManifestRewrite {
  source?: string;
  destination?: string;
}

interface RoutesManifest {
  rewrites?:
    | ManifestRewrite[]
    | {
        beforeFiles?: ManifestRewrite[];
        afterFiles?: ManifestRewrite[];
        fallback?: ManifestRewrite[];
      };
}

function assertE2EFrontendBuild() {
  const errorMessage =
    "Frontend build is missing or not built for E2E (http://127.0.0.1:4100). Run 'npm run build:e2e' in frontend/ first.";

  if (!fs.existsSync(routesManifestPath)) {
    throw new Error(errorMessage);
  }

  let manifest: RoutesManifest;
  try {
    manifest = JSON.parse(
      fs.readFileSync(routesManifestPath, "utf8")
    ) as RoutesManifest;
  } catch {
    throw new Error(errorMessage);
  }

  const rewrites = Array.isArray(manifest.rewrites)
    ? manifest.rewrites
    : [
        ...(manifest.rewrites?.beforeFiles ?? []),
        ...(manifest.rewrites?.afterFiles ?? []),
        ...(manifest.rewrites?.fallback ?? []),
      ];

  const apiRewrite = rewrites.find((entry) => entry.source === "/api/:path*");
  if (!apiRewrite?.destination?.startsWith(E2E_BACKEND_URL)) {
    throw new Error(errorMessage);
  }
}

assertE2EFrontendBuild();

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  reporter: process.env.CI
    ? [["github"], ["html", { open: "never" }]]
    : [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: "http://127.0.0.1:3000",
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: [
    {
      command: "npm run e2e:server",
      cwd: "../backend",
      url: "http://127.0.0.1:4100/api/v1/health",
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
      env: {
        ...process.env,
        E2E_PORT: "4100",
        APP_ORIGIN: "http://127.0.0.1:3000",
        NODE_ENV: "test",
      },
    },
    {
      command: "npm run start -- -p 3000",
      cwd: ".",
      url: "http://127.0.0.1:3000",
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
    },
  ],
});
