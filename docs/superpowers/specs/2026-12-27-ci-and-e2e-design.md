# Assetra CI Pipeline & Playwright E2E — Design Spec

**Date:** 2026-12-27  
**Branch:** `feat/design-rework` (executed in order: **Phase 1** Frontend Redesign → **Phase 2** ESLint Cleanup, PGlite Harness, Playwright E2E, and `.github/workflows/ci.yml` so E2E specs are written once against the final redesigned UI)  
**Status:** Draft (pending user approval)

## 1. Intent & Why

Assetra currently has no `.github/workflows/` automation and zero frontend tests:

- Backend has 383 Vitest unit/route tests (including `docs-parity.test.ts`) and an untracked local PGlite Postgres harness (`.superpowers/sdd/pg-harness/`), none of which run automatically on push or pull request.
- Frontend `npm run lint` currently fails with **32 errors and 6 warnings** (mostly React 19 `react-hooks/set-state-in-effect` and unused imports in older files), so ESLint cannot yet gate PRs.
- No automated browser tests verify that pages render cleanly, security headers hold, `BackendStartupGate` waits and unlocks, open-redirect defenses work in a real browser, or the full multi-role audit workflow survives UI changes.

**User requirement:** Run the **full CI suite** (lint, type-check, unit tests, builds, security audits, and Playwright E2E) on `main` (pushes to `main` and PRs targeting `main`), and run **only the necessary fast checks** on other feature/development branches.

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- Fix all 32 pre-existing frontend ESLint errors so `npm run lint` in `frontend/` passes with 0 errors and acts as a real blocking CI check.
- Promote the local PGlite real-Postgres server harness into a committed, self-contained `backend` E2E harness (`npm run e2e:server`) requiring zero external secrets or live Supabase accounts.
- Add a Playwright (Chromium) E2E suite covering Assetra's critical public, security, navigation, and full audit-lifecycle flows on desktop and mobile viewports.
- Add a single, clean GitHub Actions workflow (`.github/workflows/ci.yml`) implementing the branch-tiered strategy (fast path-filtered checks on non-`main` branches; full suite including Playwright E2E and `npm audit` on `main` pushes, PRs into `main`, and manual `workflow_dispatch`).

### Non-Goals
- Multi-browser matrix (Firefox/WebKit) in initial CI — Chromium desktop + mobile viewport gives high signal without tripling CI minutes.
- Visual pixel-diff snapshot testing (too brittle across OS font rendering in CI); instead assert DOM structure, visibility, computed layout/navigation behavior, security headers, and zero console/page errors.
- Automated deployment workflows (Render/Vercel already handle deploy hooks from GitHub).

### Anti-Goals
- Disabling `react-hooks/set-state-in-effect` or other ESLint rules globally to paper over errors.
- Requiring hosted Supabase credentials or mutating a real Supabase project during PR CI runs.
- Running slow Playwright browser installs and E2E suites on every draft feature-branch push.

## 3. Approaches Considered

| Approach | Summary | Tradeoff | Decision |
|---|---|---|---|
| **A. Ephemeral PGlite Backend + Branch-Tiered GitHub Actions** | Commit a clean PGlite Express harness in `backend/tests/e2e-harness/`, run Chromium Playwright against it + `next start`. Gate `main` & PRs to `main` with full CI; run path-filtered fast checks on other branches. | Does not test live Supabase Auth email delivery or hosted Storage network calls (those remain manual smoke checks), but runs in ~2–3 min with zero secrets and 100% determinism. | **Selected** — fast, free, fork-safe, and catches real SQL + API + UI regressions. |
| **B. Live Staging Supabase Project in CI** | Run backend against a dedicated staging Supabase project via GitHub Secrets and clean up after runs. | Tests real Supabase Auth/Storage, but requires maintaining a second project, breaks on forks, and flakes on Supabase rate limits. | Rejected — unnecessary fragility for PR gating. |
| **C. Mocked Frontend Fetch Only (MSW)** | Mock all `/api/v1/*` calls in Playwright without running Express or Postgres. | Faster, but misses real Express middleware, cookie handling, Next.js `/api/*` rewrites, SQL migrations, and rules-engine bugs. | Rejected — does not test real integration. |

## 4. Branch-Tiered GitHub Actions Architecture

Single workflow file: `.github/workflows/ci.yml`, using `concurrency` (`cancel-in-progress: true` per ref/PR) to save Actions minutes.

### Trigger & Tier Matrix

| Event | Tier | Jobs Executed |
|---|---|---|
| `push` to `main` | **Full** | `backend`, `frontend`, `e2e-playwright`, `security-audit` |
| `pull_request` targeting `main` | **Full** | `backend`, `frontend`, `e2e-playwright`, `security-audit` |
| `workflow_dispatch` (manual on any branch) | **Full** | `backend`, `frontend`, `e2e-playwright`, `security-audit` |
| `push` to non-`main` branches (e.g., `feat/*`) | **Necessary Fast Only** | `detect-changes` (`dorny/paths-filter@v3`) → `backend` (fast mode, only if `backend/**` changed) and/or `frontend` (fast mode, only if `frontend/**` changed). Skips `security-audit` and `e2e-playwright`. |

### Exact Job Steps

1. **`detect-changes`** (runs on non-`main` pushes only; forced `true` on Full tier):
   - Filters: `backend: ['backend/**']`, `frontend: ['frontend/**']`, `ci: ['.github/workflows/ci.yml']`.
2. **`backend` job** (Node 22, `cache: npm`, `cache-dependency-path: backend/package-lock.json`):
   - Always: `npm ci` → `npm run lint` (`tsc --noEmit`) → `npm test` (383+ Vitest tests including `docs-parity.test.ts`).
   - Full tier only: `npm run build` (`tsc`).
3. **`frontend` job** (Node 22, `cache: npm`, `cache-dependency-path: frontend/package-lock.json`):
   - Always: `npm ci` → `npx tsc --noEmit` → `npm run lint` (`eslint`, 0 errors) → `npm run build` (`next build`).
4. **`security-audit` job** (Full tier only, runs in parallel with `e2e-playwright` so newly disclosed transitive advisories never block E2E execution from reporting):
   - Runs `npm audit --omit=dev --audit-level=high` in `backend/` and `frontend/`. Fails the job if any high or critical runtime vulnerability is present (surface clearly on PRs to `main`).
5. **`e2e-playwright` job** (Full tier only, `needs: [backend, frontend]`):
   - Node 22 + cached npm for `backend` and `frontend`.
   - Install Chromium only (`npx playwright install --with-deps chromium` in `frontend/`).
   - Build frontend (`BACKEND_INTERNAL_URL=http://127.0.0.1:4100 npm run build`).
   - Run `npm run test:e2e` (Playwright `webServer` starts both `backend`'s `npm run e2e:server` on `4100` and `frontend`'s `npm run start -- -p 3000` on `3000`, waits for readiness, executes all E2E specs, and tears both down).
   - Upload `frontend/playwright-report/` and `frontend/test-results/` as GitHub Actions artifacts (`if: failure()`, retention 7 days).

## 5. Committed PGlite E2E Backend Harness

Promote `.superpowers/sdd/pg-harness/` into `backend/tests/e2e-harness/` so CI and local devs share one reliable harness:

- **Dependency:** Add `@electric-sql/pglite` (`^0.6.4`) to `backend/package.json` `devDependencies` (not runtime `dependencies`).
- **Files:**
  - `backend/tests/e2e-harness/pg-adapter.ts`: boots in-memory PGlite, executes `backend/supabase/migrations/001..007` + `seed/001_nist_csf_2_seed.sql`, and provides the PostgREST query-builder shim (`from(...)`).
  - `backend/tests/e2e-harness/server.ts`: runs via `npx vitest run` or `tsx` (`npm run e2e:server` in `backend/package.json` on `E2E_PORT || 4100`). Mocks `@supabase/supabase-js` auth/storage and `scanner.service` cleanly using the exact contracts of `auth.routes.ts` (including recovery JWT `amr` claims, `signOut`, `verifyOtp`, `admin.updateUserById`, and signed download URLs).
  - **Deterministic test control routes (mounted ONLY inside `server.ts`, never in `src/index.ts`):**
    - `POST /__e2e/reset`: resets in-memory auth users and truncates org/assessment tables between isolated specs if needed.
    - `POST /__e2e/health-mode`: accepts `{ status: 200 | 503 }` so `startup-gate.spec.ts` can boot with health returning `503`, assert the startup gate blocks mount, flip health back to `200`, and assert the site unlocks automatically without manual process killing.
- **Keep `.superpowers/sdd/pg-harness/` untouched** (it remains untracked scratch) or migrate cleanly without breaking existing `audit.test.ts` workflows.

## 6. Frontend ESLint Cleanup Plan

Before ESLint becomes a blocking CI gate, resolve all 32 existing errors in `frontend/` (explicitly scoped as mechanical hook/memoization fixes that preserve exact runtime behavior, verified by the new Playwright E2E suite):

- Delete unused legacy landing components listed in the Frontend Redesign Spec (eliminates unused-var warnings in `page.tsx`, `FlipFeatureCard`, etc.).
- Fix the 26 React 19 `react-hooks/set-state-in-effect` and `react-hooks/preserve-manual-memoization` errors across `OrgContext.tsx` and the 17 workbench/app files (`dashboard`, `assets`, `DomainVerifyModal`, `ScanResultDrawer`, `assessments`, `assessments/[id]`, `ControlCard`, `EvidencePickerDrawer`, `ScopingPanel`, `report`, `auditor`, `auditor/[assessmentId]`, `evidence`, `poam`, `org/members`, `org/audit-log`, `check-url/result`, `auth/reset-password`):
  - Move synchronous initial state updates out of bare `useEffect` bodies into async IIFEs with cancellation flags (setting state in callbacks/after `await`), or initialize state directly without redundant effect syncing, and align `useCallback`/`useMemo` dependency lists cleanly.
- CI gates on **0 errors** (`npm run lint`); warnings (such as `apiClient.ts`'s intentional full-page `window.location.href` auth redirect) remain non-blocking unless explicitly promoted later.

## 7. Playwright E2E Test Matrix (`frontend/e2e/`)

Install `@playwright/test` in `frontend/package.json` `devDependencies` with `frontend/playwright.config.ts`:
- `baseURL: "http://127.0.0.1:3000"`, `retries: process.env.CI ? 1 : 0`, `trace: "on-first-retry"`, `screenshot: "only-on-failure"`.
- Shared helper (`frontend/e2e/helpers.ts`) attaches `page.on("pageerror")` and `page.on("console")` listeners asserting zero uncaught exceptions or unexpected console errors across every test.

| Spec File | Viewport(s) | What It Proves End-to-End |
|---|---|---|
| `01-startup-gate.spec.ts` | Desktop | With `/__e2e/health-mode` set to `503`, visiting `/` renders `BackendStartupGate` and does not mount page content; flipping health to `200` automatically unlocks `/` without reload. |
| `02-landing-and-headers.spec.ts` | Desktop (1280×800) & Mobile (390×844) | `/` renders hero headline, proof preview card, 01–04 workflow, roles section, `MarketingHeader`, and `Footer`; no horizontal overflow on mobile; response headers include CSP, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, and omit `X-Powered-By`. |
| `03-auth-and-security.spec.ts` | Desktop | Register + sign-in + sign-out; `/auth?next=/%5Cevil.example` redirects to `/dashboard` (open redirect blocked); Forgot Password and `/auth/reset-password` screens render and handle missing/invalid tokens safely; Change Password modal works from sidebar. |
| `04-shell-and-navigation.spec.ts` | Desktop & Mobile | Logged-in user sees fixed left `AppSidebar` (desktop) and hamburger slide-over drawer (mobile); Org Switcher updates active org; role-gated links (`Members`, `Audit Log`, `Auditor Queue`) appear/hide accurately. |
| `05-audit-lifecycle.spec.ts` | Desktop | Full multi-user flow across two browser contexts (Admin/Lead + separate Auditor): create org → invite auditor & accept invite → register asset & run scan → create assessment → answer all 36 controls & submit → auditor sees in-scope assets + cannot finalize while controls are `Pending` → auditor reviews controls & finalizes → Gap Report shows `Controls reviewed: 36 / 36` + POA&M items appear + Audit Log viewer lists logged actions. |

## 8. Left to the Builder
- Whether to run `backend/tests/e2e-harness/server.ts` via `tsx` (devDependency) or compiled TypeScript / Vitest — whichever boots cleanly in `< 5s` on both Windows local dev and Ubuntu GitHub Actions runners without hanging on exit.
- Exact `data-testid` attributes added selectively to `AppSidebar`, `BackendStartupGate`, and control review actions where semantic role/label locators are ambiguous.
- Exact GitHub Actions runner caching keys for Playwright Chromium binaries if desired to speed up `e2e-playwright`.
