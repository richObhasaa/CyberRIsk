# Assetra CI Pipeline & Playwright E2E Implementation Plan (Phase 2)

> **For agentic workers:** REQUIRED SUB-SKILL: Use `subagent-driven-development` (recommended) or inline execution to implement this plan task-by-task. Execute **after Phase 1 (Frontend Redesign)** so Playwright E2E tests target the final redesigned UI. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bring frontend ESLint to 0 errors, commit a self-contained PGlite E2E backend harness (`npm run e2e:server`), add a 5-spec Playwright (Chromium) E2E test suite covering startup gating, landing/security headers, auth/open-redirect defenses, sidebar/org navigation, and the full multi-role NIST CSF 2.0 audit lifecycle, and wire a branch-tiered `.github/workflows/ci.yml` that runs the full suite on `main` (and PRs to `main`) and only necessary path-filtered fast checks on other branches.

**Architecture:** Fix the remaining 26 React 19 hook/memoization ESLint errors mechanically without disabling rules. Promote the real-Postgres PGlite harness into `backend/tests/e2e-harness/` with deterministic Supabase/scanner mocks and test-only `/__e2e/reset` + `/__e2e/health-mode` control routes. Run Playwright in `frontend/` against `next start` + `backend`'s `e2e:server` via `playwright.config.ts` `webServer` entries, then orchestrate both apps in a single branch-tiered GitHub Actions workflow using `dorny/paths-filter@v3`.

**Tech Stack:** TypeScript 5, ESLint 9 (`eslint-config-next` 16.5.3), `@electric-sql/pglite` `^0.6.4`, `tsx`, `@playwright/test` (Chromium), GitHub Actions (`actions/checkout@v4`, `actions/setup-node@v4`, `dorny/paths-filter@v3`, `actions/upload-artifact@v4`).

**Spec:** `docs/superpowers/specs/2026-12-27-ci-and-e2e-design.md`

## Global Constraints

- Never run `git commit`, `git push`, or `docker` commands automatically; leave changes uncommitted for the user.
- Never disable `react-hooks/set-state-in-effect`, `react-hooks/preserve-manual-memoization`, or any other ESLint rule globally or via inline `eslint-disable` comments to paper over errors.
- CI gates frontend lint on **0 errors** (`npm run lint`); warnings remain non-blocking unless explicitly promoted.
- Never mount `/__e2e/*` routes in `backend/src/index.ts` or any production code path; they may exist ONLY inside `backend/tests/e2e-harness/server.ts`.
- Never hardcode Windows absolute paths in `backend/tests/e2e-harness/`; all migration/seed paths must resolve via `path.resolve(__dirname, ...)` so the harness runs identically on Windows and Ubuntu CI runners.
- Run `e2e:server` with `NODE_ENV=test` so `backend/src/config/env.ts` supplies safe dummy Supabase env vars, `rateLimit.ts` skips IP/email rate limiting during E2E runs, and `auth.routes.ts` sets `secure: false` cookies over `http://127.0.0.1:3000`.
- Keep `.superpowers/sdd/pg-harness/` untouched; do not depend on it from committed code.
- No AI attribution anywhere in code, tests, workflows, or comments.

## Review Focus

1. **Duplicate migration execution or hardcoded paths in PGlite harness**: The legacy scratch `pgfake.ts` hardcoded a local Windows path and executed migration `007` twice. `pg-adapter.ts` must resolve migrations relative to `__dirname` and run each `001..007` file exactly once in sorted order before seeding NIST CSF 2.0, verified by booting on clean state and querying `frameworks` + `controls` (`36` rows).
2. **`BackendStartupGate` test flakiness if health mode isn't reset**: If `01-startup-gate.spec.ts` fails mid-test while `/__e2e/health-mode` is `503`, subsequent specs would stall on the startup gate. `01-startup-gate.spec.ts` must restore `{ status: 200 }` in `test.afterEach` (and `helpers.ts` must enforce healthy mode in `resetE2EState()`).
3. **Orphaned background servers on Playwright exit**: If `e2e:server` does not close its HTTP server and PGlite instance on `SIGINT`/`SIGTERM`, CI jobs hang after tests finish. `server.ts` must register `SIGINT`/`SIGTERM` handlers that close both and exit `0`.
4. **Separate browser contexts for Separation of Duties (`05-audit-lifecycle.spec.ts`)**: Signing in as Org Admin and Auditor in the same browser context shares `HttpOnly` cookies and invalidates the first session. `05-audit-lifecycle.spec.ts` must use two isolated Playwright `browser.newContext()` instances so Admin/Lead and Auditor actions run cleanly without cookie collision.
5. **GitHub Actions `paths-filter` on `push` to `main` vs. feature branches**: On `push` to `main`, `pull_request` to `main`, and `workflow_dispatch`, Full tier MUST run all 4 jobs (`backend`, `frontend`, `security-audit`, `e2e-playwright`) regardless of path filters. On `push` to non-`main` branches, `detect-changes` must gate `backend` (`backend/**`) and `frontend` (`frontend/**`) and skip `security-audit` and `e2e-playwright` (never leaving skipped jobs blocking).

---

### Task 1: Frontend ESLint 0-Error Cleanup

**Files:**
- Modify (fix 19 `react-hooks/set-state-in-effect` and 7 `react-hooks/preserve-manual-memoization` errors; 6 errors in deleted legacy landing files are already removed by Phase 1):
  - `frontend/app/context/OrgContext.tsx` (`set-state-in-effect`: 1)
  - `frontend/app/dashboard/page.tsx` (`set-state-in-effect`: 1)
  - `frontend/app/assets/page.tsx` (`preserve-manual-memoization`: 1, `set-state-in-effect`: 1)
  - `frontend/app/assets/components/DomainVerifyModal.tsx` (`set-state-in-effect`: 1)
  - `frontend/app/assets/components/ScanResultDrawer.tsx` (`set-state-in-effect`: 1)
  - `frontend/app/assessments/page.tsx` (`preserve-manual-memoization`: 1, `set-state-in-effect`: 1)
  - `frontend/app/assessments/[id]/page.tsx` (`preserve-manual-memoization`: 2, `set-state-in-effect`: 1)
  - `frontend/app/assessments/[id]/components/ControlCard.tsx` (`set-state-in-effect`: 1)
  - `frontend/app/assessments/[id]/components/EvidencePickerDrawer.tsx` (`set-state-in-effect`: 1)
  - `frontend/app/assessments/[id]/components/ScopingPanel.tsx` (`set-state-in-effect`: 1)
  - `frontend/app/assessments/[id]/report/page.tsx` (`set-state-in-effect`: 1)
  - `frontend/app/auditor/page.tsx` (`set-state-in-effect`: 1)
  - `frontend/app/auditor/[assessmentId]/page.tsx` (`set-state-in-effect`: 1)
  - `frontend/app/evidence/page.tsx` (`preserve-manual-memoization`: 1, `set-state-in-effect`: 1)
  - `frontend/app/poam/page.tsx` (`set-state-in-effect`: 1)
  - `frontend/app/org/members/page.tsx` (`preserve-manual-memoization`: 1, `set-state-in-effect`: 1)
  - `frontend/app/org/audit-log/page.tsx` (`preserve-manual-memoization`: 1, `set-state-in-effect`: 1)
  - `frontend/app/check-url/result/page.tsx` (`set-state-in-effect`: 1)
  - `frontend/app/auth/reset-password/page.tsx` (`set-state-in-effect`: 1)

**Interfaces:**
- Produces: Zero ESLint errors across `frontend/` (`npm run lint` exits `0`), preserving exact runtime behavior for every page and hook (verified in Task 4 Playwright E2E).

- [ ] **Step 1: Inspect the exact error lines in the 19 files**

Run: `Push-Location frontend; npx eslint . --format unix | Select-String "\[Error/"; Pop-Location`  
Confirm the remaining error list (expected: 26 errors across the 19 files above, plus 0 errors in Phase 1 redesigned components).

- [ ] **Step 2: Fix `react-hooks/set-state-in-effect` and `react-hooks/preserve-manual-memoization` cleanly across all 19 files**

Apply mechanical, behavior-preserving React 19 fixes (no `eslint-disable` comments):
- For data-fetching effects that synchronously call `setLoading(true)` or invoke a `useCallback` that synchronously calls `setState` inside `useEffect`: move the async fetch into an async IIFE (`let cancelled = false; (async () => { ... })()`) or trigger `setLoading(true)` inside the event handler / microtask callback after an `await` (or derive loading from `(fetchedKey !== currentKey)` state) so React never flags synchronous cascading renders in effect bodies.
- For prop-syncing effects (e.g., `ControlCard`, `DomainVerifyModal`, `ScanResultDrawer`, `EvidencePickerDrawer`, `ScopingPanel`, `auth/reset-password`): either reset via a `key` prop on the dialog/drawer, initialize state directly from props/URL params, or update inside the user-event callback that opens the modal/drawer.
- For `preserve-manual-memoization` (in `assets/page.tsx`, `assessments/page.tsx`, `assessments/[id]/page.tsx`, `evidence/page.tsx`, `org/members/page.tsx`, `org/audit-log/page.tsx`): align `useCallback` / `useMemo` dependency arrays with the exact values referenced inside the callback body (e.g., pass `activeOrg?.id` or the full `activeOrg` object consistently as the React Compiler expects).

- [ ] **Step 3: Verify 0 ESLint errors, clean types, and clean build**

Run: `Push-Location frontend; npm run lint; npx tsc --noEmit; npm run build; Pop-Location`  
Expected: all three commands exit `0` with 0 ESLint errors.

---

### Task 2: Committed PGlite E2E Backend Harness (`backend/tests/e2e-harness/`)

**Files:**
- Modify: `backend/package.json` (add `@electric-sql/pglite@^0.6.4` and `tsx@^4.19.0` to `devDependencies`; add `"e2e:server": "tsx tests/e2e-harness/server.ts"` script)
- Create: `backend/tests/e2e-harness/pg-adapter.ts`
- Create: `backend/tests/e2e-harness/server.ts`

**Interfaces:**
- Produces:
  - `npm run e2e:server` in `backend/` listening on `http://127.0.0.1:${E2E_PORT || 4100}`
  - Real Express API (`/api/v1/*`) backed by in-memory PGlite running migrations `001..007` + `seed/001_nist_csf_2_seed.sql`
  - Test-only HTTP control endpoints (mounted ONLY in `server.ts`, never in `src/index.ts`):
    - `POST /__e2e/reset` → `200 { success: true }` (clears in-memory auth users/sessions/files, resets health mode to `200`, and truncates all non-seed org/assessment/asset/scan/evidence/poam/audit tables)
    - `POST /__e2e/health-mode` with body `{ status: 200 | 503 }` → `200 { success: true, healthStatus }` (when `503`, `GET /api/v1/health` responds `503 { success: false, status: "starting" }` before reaching `healthRouter`)
    - `POST /__e2e/verify-domain` (optional helper if full-profile scan is needed) or mocked `runPassiveScan` returning deterministic findings for `quick` and `full` scans

- [ ] **Step 1: Add devDependencies and script in `backend/package.json`**

Run: `Push-Location backend; npm install --save-dev @electric-sql/pglite@^0.6.4 tsx@^4.19.0; Pop-Location`  
Add `"e2e:server": "tsx tests/e2e-harness/server.ts"` to `backend/package.json` `"scripts"`.

- [ ] **Step 2: Create `backend/tests/e2e-harness/pg-adapter.ts`**

Implement a clean, cross-platform PGlite adapter exporting:
- `initDatabase(): Promise<void>` — creates `schema auth` + `auth.uid()`, reads `path.resolve(__dirname, "../../supabase/migrations")` sorted alphabetically, strips `CREATE EXTENSION ...;`, executes each `.sql` file **once**, then executes `path.resolve(__dirname, "../../supabase/seed/001_nist_csf_2_seed.sql")`. Asserts `SELECT count(*)::int FROM controls` equals `36`.
- `resetDatabase(): Promise<void>` — truncates all runtime tables (`organizations`, `organization_members`, `organization_invites`, `organization_domains`, `assets`, `asset_scans`, `scan_findings`, `assessments`, `assessment_assets`, `assessment_editors`, `assessment_responses`, `evidence_items`, `evidence_links`, `poam_items`, `audit_logs` — via `TRUNCATE ... RESTART IDENTITY CASCADE`) while keeping seeded `frameworks`, `framework_functions`, and `controls` intact.
- `closeDatabase(): Promise<void>` — closes the PGlite instance cleanly.
- `from(table: string)` — PostgREST query-builder shim supporting `.select(cols, { count, head })`, `.insert()`, `.upsert(data, { onConflict, ignoreDuplicates })`, `.update()`, `.delete()`, `.eq()`, `.neq()`, `.lt()`, `.gt()`, `.lte()`, `.gte()`, `.in()`, `.is()`, `.not()`, `.ilike()`, `.order()`, `.range()`, `.limit()`, `.single()`, `.maybeSingle()`.

- [ ] **Step 3: Create `backend/tests/e2e-harness/server.ts`**

Before importing `../../src/index`:
1. Set `process.env.NODE_ENV = "test"`, `process.env.APP_ORIGIN = process.env.APP_ORIGIN ?? "http://127.0.0.1:3000"`, `process.env.PORT = process.env.E2E_PORT ?? "4100"`.
2. Build in-memory auth/storage mock implementing every method called by `auth.routes.ts`, `org.routes.ts`, `evidence.routes.ts`, and `requireAuth.ts`:
   - `supabaseAdmin`: `.from`, `.auth.getUser(token)`, `.auth.admin.getUserById(id)`, `.auth.admin.updateUserById(id, { password })`, `.auth.admin.signOut(token, scope)`, `.storage.from(bucket)` (`upload`, `remove`, `createSignedUrl`).
   - `createSupabaseUserClient()`: `.auth.signUp`, `.auth.signInWithPassword`, `.auth.refreshSession`, `.auth.resetPasswordForEmail`, `.auth.verifyOtp`, `.auth.resend`.
   - `runPassiveScan(input)`: deterministic passive scan returning valid `ScanResult` with `createFinding("NO_HTTPS_REDIRECT", "high", ...)` and `createFinding("CSP_MISSING", "medium", ...)` (plus `observations.http.statusCode = 200`, `tls.available = true`, `dns.resolved = true`).
3. Intercept module loading via `Module._load` (for `../../src/db/supabase` and `../../src/modules/scanner/scanner.service`) before calling `require("../../src/index")`.
4. Wrap `createApp()` in an outer Express app (or mount middleware ahead of `createApp()`):
   - `POST /__e2e/reset`: clears in-memory auth/session/file maps, sets `healthStatus = 200`, calls `await resetDatabase()`, returns `200 { success: true }`.
   - `POST /__e2e/health-mode`: validates `status === 200 || status === 503`, updates `healthStatus`, returns `200 { success: true, healthStatus }`.
   - Middleware on `GET /api/v1/health`: if `healthStatus === 503`, returns `503 { success: false, status: "starting" }`; otherwise calls `next()` into `createApp()`.
   - Mount `createApp()`.
5. Call `await initDatabase()`, bind `127.0.0.1` on `Number(process.env.E2E_PORT || 4100)`, log `E2E_SERVER_READY`, and register `SIGINT` + `SIGTERM` handlers that call `server.close()` and `await closeDatabase()` before `process.exit(0)`.

- [ ] **Step 4: Verify E2E backend harness live**

Start `npm run e2e:server` briefly in `backend/` and verify with HTTP requests:
- `GET http://127.0.0.1:4100/api/v1/health` → `200` with `supabase: "connected"`.
- `POST http://127.0.0.1:4100/__e2e/health-mode` (`{"status":503}`) → next `GET /api/v1/health` returns `503`; flip back to `200` → returns `200`.
- `POST http://127.0.0.1:4100/api/v1/auth/register` creates a user and sets cookies; `POST /__e2e/reset` clears state and returns `200`.
- Existing backend suite still passes: `Push-Location backend; npm run lint; npm test; Pop-Location` (383+ tests passing, exit 0).

---

### Task 3: Playwright Configuration, Helpers & `.gitignore`

**Files:**
- Modify: `frontend/package.json` (add `@playwright/test` to `devDependencies`; add `"test:e2e": "playwright test"` script)
- Create: `frontend/playwright.config.ts`
- Create: `frontend/e2e/helpers.ts`
- Modify: `.gitignore` (ignore `frontend/playwright-report/` and `frontend/test-results/`)

**Interfaces:**
- Consumes: `backend` `npm run e2e:server` on `http://127.0.0.1:4100` (Task 2), `frontend` production build `npm run start -- -p 3000`
- Produces:
  - `attachErrorGuards(page: Page, options?: { allowedStatusErrors?: number[] }): { assertNoErrors: () => void }` in `frontend/e2e/helpers.ts`
  - `resetE2EState(request: APIRequestContext): Promise<void>` in `frontend/e2e/helpers.ts`
  - `setHealthMode(request: APIRequestContext, status: 200 | 503): Promise<void>` in `frontend/e2e/helpers.ts`
  - `registerAndSignIn(page: Page, user: { email: string; password: string; fullName: string }): Promise<void>` in `frontend/e2e/helpers.ts`

- [ ] **Step 1: Install `@playwright/test` and Chromium browser binary**

Run: `Push-Location frontend; npm install --save-dev @playwright/test; npx playwright install chromium; Pop-Location`  
Add `"test:e2e": "playwright test"` to `frontend/package.json` `"scripts"`.

- [ ] **Step 2: Create `frontend/playwright.config.ts`**

Configure Playwright:
- `testDir: "./e2e"`, `fullyParallel: false`, `workers: 1` (specs share one ephemeral PGlite server and reset cleanly between files), `forbidOnly: !!process.env.CI`, `retries: process.env.CI ? 1 : 0`, `timeout: 60_000`.
- `reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : [["list"], ["html", { open: "never" }]]`.
- `use: { baseURL: "http://127.0.0.1:3000", trace: "on-first-retry", screenshot: "only-on-failure" }`.
- Single project: `{ name: "chromium", use: { ...devices["Desktop Chrome"] } }`.
- `webServer` array with two servers:
  1. Backend: `command: "npm run e2e:server"`, `cwd: "../backend"`, `url: "http://127.0.0.1:4100/api/v1/health"`, `reuseExistingServer: !process.env.CI`, `timeout: 30_000`, `env: { E2E_PORT: "4100", APP_ORIGIN: "http://127.0.0.1:3000", NODE_ENV: "test" }`.
  2. Frontend: `command: "npm run start -- -p 3000"`, `cwd: "."`, `url: "http://127.0.0.1:3000"`, `reuseExistingServer: !process.env.CI`, `timeout: 30_000`, `env: { BACKEND_INTERNAL_URL: "http://127.0.0.1:4100" }`.

- [ ] **Step 3: Create `frontend/e2e/helpers.ts` and update `.gitignore`**

Implement `E2E_BACKEND_URL = "http://127.0.0.1:4100"`, `setHealthMode`, `resetE2EState` (always sets health mode `200` then calls `POST /__e2e/reset`), `attachErrorGuards` (collects all `pageerror` exceptions and unexpected `console.error` messages, failing cleanly in `assertNoErrors()`), and `registerAndSignIn` helper.  
Add `frontend/playwright-report/` and `frontend/test-results/` to root `.gitignore`.

- [ ] **Step 4: Type-check Playwright config and helpers**

Run: `Push-Location frontend; npx tsc --noEmit; npm run lint; Pop-Location`  
Expected: exit 0 with 0 errors.

---

### Task 4: Implement the 5 Playwright E2E Spec Files (`frontend/e2e/`)

**Files:**
- Create: `frontend/e2e/01-startup-gate.spec.ts`
- Create: `frontend/e2e/02-landing-and-headers.spec.ts`
- Create: `frontend/e2e/03-auth-and-security.spec.ts`
- Create: `frontend/e2e/04-shell-and-navigation.spec.ts`
- Create: `frontend/e2e/05-audit-lifecycle.spec.ts`
- Modify (only if needed for unambiguous locators): add minimal `data-testid` attributes in `BackendStartupGate.tsx` or `AppSidebar.tsx` without changing visuals or logic.

**Interfaces:**
- Consumes: `attachErrorGuards`, `resetE2EState`, `setHealthMode`, `registerAndSignIn` (Task 3); redesigned `/` & `AppSidebar` structure (Phase 1); PGlite harness (Task 2).

- [ ] **Step 1: Create `frontend/e2e/01-startup-gate.spec.ts`**

- `test.afterEach` unconditionally calls `await setHealthMode(request, 200)` (Review Focus #2).
- Test: set health mode to `503` → navigate to `/` → assert `[role="status"]` startup gate (`BackendStartupGate`) is visible with `"Connecting to Assetra"` / `"Waking up"` and hero headline is NOT mounted → flip health mode to `200` → assert startup gate disappears and hero headline `"Prove your security posture. Do not just claim it."` mounts automatically without page reload.

- [ ] **Step 2: Create `frontend/e2e/02-landing-and-headers.spec.ts`**

- Desktop (`1280×800`): capture main `GET /` response; assert status `200` and security headers:
  - `content-security-policy` contains `img-src 'self' data: blob:` and does NOT contain `images.unsplash.com`
  - `x-frame-options` equals `DENY`
  - `x-content-type-options` equals `nosniff`
  - `referrer-policy` equals `strict-origin-when-cross-origin`
  - `permissions-policy` present
  - `x-powered-by` is undefined
- Assert hero headline, `ProofPreviewCard` (`CTRL-ENC-TRANSIT`, `2.00`, `NO_HTTPS_REDIRECT`), `#workflow` (steps `01`–`04`), `#capabilities`, `#roles` (4 roles), `MarketingHeader`, and `Footer` render with zero `pageerror` / console errors.
- Mobile (`390×844`): assert `document.documentElement.scrollWidth <= window.innerWidth` (zero horizontal overflow) and mobile `MarketingHeader` menu toggle opens/closes cleanly.

- [ ] **Step 3: Create `frontend/e2e/03-auth-and-security.spec.ts`**

- Reset E2E state in `beforeEach`.
- Register a new user, verify redirect to `/dashboard`, sign out via `/logout`, sign back in.
- Open-redirect defense: navigate to `/auth?next=/%5Cevil.example` (and `/auth?next=//evil.example`), sign in, assert final URL is `/dashboard` (never external).
- Forgot Password view renders and submits cleanly with generic non-enumerating success message.
- `/auth/reset-password` with missing/invalid token shows safe invalid-link state without crashing.
- Open `Change password` modal from `AppSidebar`, change password, sign out, and sign in with the new password.

- [ ] **Step 4: Create `frontend/e2e/04-shell-and-navigation.spec.ts`**

- Reset E2E state; create two organizations (`Org Alpha` as `org_admin` and a second org where user is a different role or second org as `org_admin`).
- Desktop (`1280×800`): assert fixed `[data-testid="app-sidebar"]` is visible, `MarketingHeader` is NOT rendered on `/dashboard`, Org Switcher switches active org cleanly, and `Members` + `Audit Log` links appear for `org_admin` while `Auditor Queue` hides when user is not an auditor.
- Nested route active state (Phase 1 Review Focus #1): verify navigating to `/assessments` and `/user-manual` switches shells cleanly (`/user-manual` shows `MarketingHeader` + `Footer` and does NOT render `AppSidebar`).
- Mobile (`390×844`): assert desktop sidebar is hidden, clicking `[data-testid="mobile-menu-button"]` opens `[data-testid="mobile-sidebar-drawer"]`, navigating to `/assets` auto-closes the drawer, and zero horizontal overflow occurs.

- [ ] **Step 5: Create `frontend/e2e/05-audit-lifecycle.spec.ts`**

- Reset E2E state; create two isolated browser contexts (`adminContext` and `auditorContext`, Review Focus #4):
  1. **Admin/Lead context**: register + sign in → create organization `"Acme Security"` → invite `auditor@acme.test` as `auditor` and capture invite link/token.
  2. **Auditor context**: register + sign in as `auditor@acme.test` → accept invite → verify `Auditor Queue` appears in `AppSidebar` and `Members` does NOT.
  3. **Admin/Lead context**: register web asset `portal.acme.com` (`https://portal.acme.com`, High CIA) → trigger quick scan (asserting deterministic findings persist) → create NIST CSF 2.0 assessment → answer all 36 controls (via API helper or UI bulk/form flow — keep at least 3 controls answered through the real UI `ControlCard` to exercise UI save-queue, and fill remaining controls cleanly so the test completes in `< 30s`) → submit assessment.
  4. **Auditor context**: open `/auditor` → open the submitted assessment → assert in-scope asset `portal.acme.com` is visible → attempt to finalize while controls are still `Pending` and assert finalization is blocked → mark controls reviewed (via UI on sample controls + API for bulk remaining if needed for speed) → finalize assessment.
  5. **Admin/Lead context**: open Gap Report (`/assessments/[id]/report`) → assert `Controls reviewed: 36 / 36` → open `/poam` and assert open remediation items appear → open `/org/audit-log` and assert logged lifecycle actions appear.
- Assert zero `pageerror` and zero unexpected `console.error` across both contexts.

- [ ] **Step 6: Run the complete Playwright suite locally**

Build frontend with E2E backend URL and run all 5 specs:
```powershell
Push-Location frontend
$env:BACKEND_INTERNAL_URL="http://127.0.0.1:4100"
npm run build
npm run test:e2e
Pop-Location
```
Expected: all 5 spec files pass (`0` failures), both `webServer` processes exit cleanly with no lingering Node process on ports `3000` or `4100`.

---

### Task 5: Branch-Tiered GitHub Actions Workflow (`.github/workflows/ci.yml`)

**Files:**
- Create: `.github/workflows/ci.yml`

**Interfaces:**
- Consumes:
  - `backend` scripts: `npm run lint`, `npm test`, `npm run build`, `npm run e2e:server`
  - `frontend` scripts: `npx tsc --noEmit`, `npm run lint`, `npm run build`, `npm run test:e2e`
- Produces: Single GitHub Actions workflow implementing the exact branch-tiered matrix from Section 4 of the spec.

- [ ] **Step 1: Create `.github/workflows/ci.yml`**

Configure:
- `name: CI`
- `on`:
  - `push: { branches: ["**"] }`
  - `pull_request: { branches: ["main"] }`
  - `workflow_dispatch:`
- `concurrency: { group: "${{ github.workflow }}-${{ github.ref }}", cancel-in-progress: true }`
- Helper expression for Full tier:
  `is_full`: `github.event_name == 'workflow_dispatch' || github.event_name == 'pull_request' || github.ref == 'refs/heads/main'`
- **Job 1: `detect-changes`** (`runs-on: ubuntu-latest`, outputs `run_backend`, `run_frontend`, `run_full`):
  - On Full tier: outputs `run_full=true`, `run_backend=true`, `run_frontend=true`.
  - On non-`main` pushes: `actions/checkout@v4` with `fetch-depth: 0` (so multi-commit and brand-new feature branches diff cleanly), then `dorny/paths-filter@v3` with filters `backend: ['backend/**']`, `frontend: ['frontend/**']`, `ci: ['.github/workflows/ci.yml']`; sets `run_backend = backend || ci`, `run_frontend = frontend || ci`, `run_full = false`.
- **Job 2: `backend`** (`needs: detect-changes`, `if: needs.detect-changes.outputs.run_backend == 'true'`):
  - `actions/checkout@v4` → `actions/setup-node@v4` (`node-version: 22`, `cache: npm`, `cache-dependency-path: backend/package-lock.json`).
  - `working-directory: backend`: `npm ci`, `npm run lint`, `npm test`, and `if: needs.detect-changes.outputs.run_full == 'true'` → `npm run build`.
- **Job 3: `frontend`** (`needs: detect-changes`, `if: needs.detect-changes.outputs.run_frontend == 'true'`):
  - `actions/checkout@v4` → `actions/setup-node@v4` (`node-version: 22`, `cache: npm`, `cache-dependency-path: frontend/package-lock.json`).
  - `working-directory: frontend`: `npm ci`, `npx tsc --noEmit`, `npm run lint`, `npm run build`.
- **Job 4: `security-audit`** (`needs: detect-changes`, `if: needs.detect-changes.outputs.run_full == 'true'`):
  - Parallel with `e2e-playwright` so newly disclosed transitive advisories never block E2E execution.
  - `actions/checkout@v4` → `actions/setup-node@v4` (`node-version: 22`).
  - Runs `npm ci` + `npm audit --omit=dev --audit-level=high` in `backend/` and in `frontend/`.
- **Job 5: `e2e-playwright`** (`needs: [detect-changes, backend, frontend]`, `if: needs.detect-changes.outputs.run_full == 'true'`):
  - `actions/checkout@v4` → `actions/setup-node@v4` (`node-version: 22`, `cache: npm`, `cache-dependency-path: | backend/package-lock.json frontend/package-lock.json`).
  - `npm ci` in `backend/`, `npm ci` in `frontend/`.
  - `npx playwright install --with-deps chromium` in `frontend/`.
  - `BACKEND_INTERNAL_URL=http://127.0.0.1:4100 npm run build` in `frontend/`.
  - `npm run test:e2e` in `frontend/`.
  - `if: failure()`: `actions/upload-artifact@v4` uploading `frontend/playwright-report/` and `frontend/test-results/` (`retention-days: 7`).

- [ ] **Step 2: Validate workflow YAML syntax and run full local parity check**

Run:
1. YAML parse check using `backend`'s existing `yaml` package:
   `node -e "const fs=require('fs'), yaml=require('./backend/node_modules/yaml'); const doc=yaml.parse(fs.readFileSync('.github/workflows/ci.yml','utf8')); console.log('Jobs:', Object.keys(doc.jobs).join(', '));"`
   Expected: prints `Jobs: detect-changes, backend, frontend, security-audit, e2e-playwright` with exit `0`.
2. Verify full local parity across both apps:
   - `Push-Location backend; npm run lint; npm test; npm run build; npm audit --omit=dev --audit-level=high; Pop-Location`
   - `Push-Location frontend; npx tsc --noEmit; npm run lint; npm run build; npm audit --omit=dev --audit-level=high; npm run test:e2e; Pop-Location`
   Expected: every command exits `0`.
