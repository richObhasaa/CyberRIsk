# Assetra M1 — Foundation, Security, RBAC & CCF Schema Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Clean legacy prototype routes off `main`, establish greenfield multi-tenant Supabase migrations + NIST CSF 2.0 Common Control Framework (CCF) seed, and ship hardened `httpOnly` cookie authentication, multi-org RBAC, and copyable-link member invitations under the **Assetra** brand.

**Architecture:** Modular monolith inside `backend/src/` (Express + TypeScript + Zod + Helmet + `cookie-parser` + `express-rate-limit`) fronted by Next.js 16 App Router proxying `/api/:path*` same-site via `next.config.ts`. All tenant tables carry `organization_id` with Postgres RLS policies and server-side `requireOrgRole` middleware; strictly 1 role per user per organization (`org_admin`, `security_lead`, `contributor`, `auditor`).

**Tech Stack:** Node 20+, Express 4, TypeScript 5, Supabase Postgres + Auth (`@supabase/supabase-js`), Zod, Helmet, `cookie-parser`, `express-rate-limit`, Vitest + Supertest, Next.js 16, React 19, Tailwind CSS v4.

**Spec:**
- [2026-12-23-assetra-audit-platform-design.md](../specs/2026-12-23-assetra-audit-platform-design.md)
- [2026-12-23-assetra-core-features-detail.md](../specs/2026-12-23-assetra-core-features-detail.md)

## Global Constraints
- **Brand:** **Assetra** everywhere (no "CyberRisk" copy in UI, API headers, Swagger, PDFs, or docs).
- **Greenfield DB:** Clean migrations `001..006` + NIST CSF 2.0 seed; no legacy data backfill.
- **Auth Sessions:** `httpOnly`, `SameSite=Lax`, `Secure` (when `NODE_ENV === "production"`) cookies `assetra_access` and `assetra_refresh`; zero JWT storage in `localStorage`.
- **RBAC:** Strictly 1 role per user per org (`UNIQUE(organization_id, user_id)`); no self-joining existing orgs by name; no contributor submit delegation; copyable 7-day invite links only (no outbound email provider in M1).
- **Operational Guardrails:** Never run `git commit`, `git push`, or any `docker` / `docker compose` command automatically. Archive of legacy v1/v2 routes is created manually by the user on a separate branch before committing `main`.
- **Dependencies:** Backend adds `zod`, `helmet`, `cookie-parser`, `express-rate-limit`, `vitest`, `supertest` (+ `@types/*`); remove unused backend packages from `frontend/package.json`.

## Review Focus
1. **Duplicate organization name hijack attempt:** Two users calling `POST /api/v1/orgs` with the exact same `name` must produce two distinct organizations with unique `slug`s—the second user must never be added to the first org. *(Tested in Task 4)*
2. **Email mismatch or expired/reused invite token:** Accepting an invite token while logged in with a different email, after `expires_at`, or a second time after `accepted_at` must return `403`/`410` and never create a membership row. *(Tested in Task 4)*
3. **Cross-tenant IDOR on org routes:** A valid authenticated user belonging to Org A calling `/api/v1/orgs/:orgBId/*` must receive `403 Forbidden`, never `200` or Org B metadata. *(Tested in Task 3 & Task 4)*
4. **Last `org_admin` lockout prevention:** Demoting or deleting the sole remaining `org_admin` in an organization must be rejected with `409 Conflict` so an org can never become orphaned. *(Tested in Task 4)*
5. **Expired access cookie silent refresh:** A frontend API call receiving `401` must call `POST /api/v1/auth/refresh` once with `credentials: "include"` and retry the original request without reading tokens from `localStorage`. *(Tested in Task 5)*

---

## File Structure

- **Archive Cleanup (Delete from `main`):**
  - `frontend/app/audit/` (all files), `frontend/app/admin/`, `frontend/app/lib/demoApi.ts`, `frontend/app/lib/assessment.ts`
  - `frontend/app/user-dashboard/`, `frontend/app/auditor-dashboard/`, `frontend/app/admin-dashboard/`
  - `backend/src/routes/audit.routes.js`, `backend/src/auth/verifyToken.ts`, `backend/chatbot/` (unused duplicates `routes/chat.ts`, `services/aiservice.ts`, `services/supabaseService.ts`, `utils/upload.js`), `backend/services/assessment.service.ts`, `tets.html`
- **Database Migrations & Seed (Create):**
  - `backend/supabase/migrations/001_core_orgs_rbac.sql`
  - `backend/supabase/migrations/002_domains_assets_scans.sql`
  - `backend/supabase/migrations/003_ccf_frameworks.sql`
  - `backend/supabase/migrations/004_evidence_vault.sql`
  - `backend/supabase/migrations/005_assessments_rules_poam.sql`
  - `backend/supabase/migrations/006_rls_and_audit_logs.sql`
  - `backend/supabase/seed/001_nist_csf_2_seed.sql`
- **Backend Core & M1 Modules (Create / Modify):**
  - `backend/package.json`, `backend/vitest.config.ts`, `backend/src/config/env.ts`, `backend/src/db/supabase.ts`
  - `backend/src/middleware/requireAuth.ts`, `backend/src/middleware/requireOrgRole.ts`, `backend/src/middleware/validate.ts`, `backend/src/middleware/rateLimit.ts`, `backend/src/middleware/errorHandler.ts`
  - `backend/src/modules/audit-log/auditLog.service.ts`
  - `backend/src/modules/auth/auth.routes.ts`, `backend/src/modules/auth/auth.schemas.ts`
  - `backend/src/modules/organizations/org.routes.ts`, `backend/src/modules/organizations/org.service.ts`, `backend/src/modules/organizations/org.schemas.ts`
  - `backend/src/modules/frameworks/framework.routes.ts`
  - `backend/src/index.ts` (rewrite to mount `/api/v1/*` cleanly)
- **Frontend Core & M1 UI (Create / Modify):**
  - `frontend/next.config.ts`, `frontend/package.json`
  - `frontend/app/lib/apiClient.ts` (replaces `api.ts` + `auth.ts` localStorage logic with cookie-based `fetch(..., { credentials: "include" })`)
  - `frontend/app/context/OrgContext.tsx` (active org switcher + current user role)
  - `frontend/app/auth/page.tsx`, `frontend/app/logout/page.tsx`, `frontend/app/invites/[token]/page.tsx`
  - `frontend/app/dashboard/page.tsx`, `frontend/app/org/members/page.tsx`
  - `frontend/app/components/Navbar.tsx`, `frontend/app/components/ProtectedRoute.tsx`, `frontend/app/page.tsx`

---

### Task 1: Legacy Cleanup, Test Harness & Hardened Env/Middleware Scaffold

**Files:**
- Delete: `frontend/app/audit/**`, `frontend/app/admin/**`, `frontend/app/lib/demoApi.ts`, `frontend/app/lib/assessment.ts`, `frontend/app/user-dashboard/**`, `frontend/app/auditor-dashboard/**`, `frontend/app/admin-dashboard/**`, `backend/src/routes/audit.routes.js`, `backend/src/auth/verifyToken.ts`, `backend/chatbot/routes/chat.ts`, `backend/chatbot/services/aiservice.ts`, `backend/chatbot/services/supabaseService.ts`, `backend/chatbot/utils/upload.js`, `backend/services/assessment.service.ts`, `tets.html`
- Modify: `backend/package.json`, `frontend/package.json`, `frontend/next.config.ts`, `backend/src/config/env.ts`, `.env.example`
- Create: `backend/vitest.config.ts`, `backend/src/middleware/validate.ts`, `backend/src/middleware/rateLimit.ts`, `backend/src/middleware/errorHandler.ts`
- Test: `backend/tests/m1/middleware.test.ts`

**Interfaces:**
- Produces:
  - `ENV` in `backend/src/config/env.ts`: `{ SUPABASE_URL: string; SUPABASE_PUBLISHABLE_KEY: string; SUPABASE_SECRET_KEY: string; APP_ORIGIN: string; PORT: number; NODE_ENV: "development" | "test" | "production"; DEEPSEEK_API_KEY?: string }` *(uses Supabase's new `sb_publishable_...` and `sb_secret_...` keys instead of deprecated `anon` / `service_role` JWT keys)*
  - `validate(schemas: { body?: ZodSchema; query?: ZodSchema; params?: ZodSchema }): RequestHandler`
  - `authRateLimiter`, `scanRateLimiter`, `apiRateLimiter` in `backend/src/middleware/rateLimit.ts`
  - `AppError(statusCode: number, code: string, message: string, details?: unknown)` + `errorHandler: ErrorRequestHandler`

- [ ] **Step 1:** Remove the listed dead/legacy files from `main` (remind user to create `archive/legacy-v1-v2` manually beforehand if they haven't already).
- [ ] **Step 2:** Update `backend/package.json` to add `zod`, `helmet`, `cookie-parser`, `express-rate-limit` (runtime) and `vitest`, `supertest`, `@types/cookie-parser`, `@types/supertest` (dev), plus `"test": "vitest run"`. Remove unused `helmet`, `multer`, `pdf-parse`, `mammoth`, `tesseract.js`, and legacy `tailwind` from `frontend/package.json`. Run `npm install` in both directories.
- [ ] **Step 3:** Update `frontend/next.config.ts` so `/api/:path*` rewrites to `${process.env.BACKEND_INTERNAL_URL || "http://localhost:4000"}/api/:path*`. Populate `.env.example` with placeholder variable names (zero real keys).
- [ ] **Step 4:** Implement Zod-validated `ENV` in `backend/src/config/env.ts` (`DEEPSEEK_API_KEY` optional per LLM-optional rule), `validate()` returning `422` with structured Zod issues, `AppError` + `errorHandler` stripping stack traces in responses, and rate limiters (`authRateLimiter`: 10 req / 15 min, disabled cleanly when `ENV.NODE_ENV === "test"` unless explicitly tested).
- [ ] **Step 5:** Write `backend/tests/m1/middleware.test.ts` verifying:
  - `validate()` rejects invalid payloads with `422` and passes typed data on valid input.
  - `errorHandler` hides internal `Error` stack traces (`500` generic message) while returning structured `{ success: false, code, message }` for `AppError`.
- [ ] **Step 6:** Run `cd backend; npx vitest run tests/m1/middleware.test.ts; npm run lint` — Expected: all tests PASS, 0 TypeScript errors.

---

### Task 2: Greenfield Supabase SQL Migrations (001–006) & NIST CSF 2.0 CCF Seed

**Files:**
- Create: `backend/supabase/migrations/001_core_orgs_rbac.sql`
- Create: `backend/supabase/migrations/002_domains_assets_scans.sql`
- Create: `backend/supabase/migrations/003_ccf_frameworks.sql`
- Create: `backend/supabase/migrations/004_evidence_vault.sql`
- Create: `backend/supabase/migrations/005_assessments_rules_poam.sql`
- Create: `backend/supabase/migrations/006_rls_and_audit_logs.sql`
- Create: `backend/supabase/seed/001_nist_csf_2_seed.sql`
- Test: `backend/tests/m1/migrations.test.ts`

**Interfaces:**
- Produces: Complete Postgres schema matching Spec §7 verbatim:
  - `001`: `organizations` (`slug` unique), `organization_members` (`UNIQUE(organization_id, user_id)`, role check enum), `organization_invites` (`token_hash`, `expires_at`, `accepted_at`).
  - `002`: `organization_domains` (`UNIQUE(organization_id, domain)`), `organization_assets` (`cia_impact_score`, `status`), `asset_scans` (`scan_profile`), `asset_scan_findings`.
  - `003`: `frameworks`, `framework_domains`, `framework_requirements`, `controls` (`applicable_asset_types`, `scoping_tags`, `rubric_json`), `control_framework_mappings`.
  - `004`: `evidence_artifacts` (`sha256_hash`, `auditor_status`, trigger blocking `DELETE`/`UPDATE` of file metadata when linked to a `finalized` assessment).
  - `005`: `assessments`, `assessment_editors`, `assessment_asset_snapshots`, `control_assessments` (`evidence_snapshot_json`, `flags_json`), `control_assessment_evidence`, `assessment_domain_results`, `poam_items` (`accepted_by`).
  - `006`: Append-only `audit_logs` (Postgres rule/trigger forbidding `UPDATE` and `DELETE`) + RLS enabled with tenant membership policies on all org-scoped tables.
  - Seed: `nist_csf_2` framework, 6 domains (`GV`, `ID`, `PR`, `DE`, `RS`, `RC`), 36 high-impact canonical controls covering all 6 functions (including `CTRL-ENC-TRANSIT`, `CTRL-WEB-HARDENING`, `CTRL-DOMAIN-DNS`, `CTRL-NET-EXPOSURE` mapped to `PR.DS-02`, `PR.PS-01`, `ID.RA-01`, `PR.IR-01`, `ID.AM-01`) with plain-English 1–5 `rubric_json`, `audience_tag`, `applicable_asset_types`, and `scoping_tags`.

- [ ] **Step 1:** Author SQL migrations `001` through `006` using idempotent `CREATE TABLE IF NOT EXISTS` / explicit `CHECK` constraints, indexes on `organization_id`, and the `audit_logs` immutability trigger.
- [ ] **Step 2:** Author `backend/supabase/seed/001_nist_csf_2_seed.sql` with all 6 NIST CSF 2.0 domains and 36 canonical controls with complete 5-level `rubric_json` and `control_framework_mappings`.
- [ ] **Step 3:** Write `backend/tests/m1/migrations.test.ts` (static SQL & seed integrity checks) verifying:
  - All 6 migration files parse cleanly and declare every table required by Spec §7.
  - Seed file defines all 6 NIST CSF 2.0 domains (`GV`, `ID`, `PR`, `DE`, `RS`, `RC`), defines `CTRL-ENC-TRANSIT`, `CTRL-WEB-HARDENING`, `CTRL-DOMAIN-DNS`, `CTRL-NET-EXPOSURE`, and every seeded control has valid 1–5 rubric keys and valid `audience_tag`.
- [ ] **Step 4:** Run `cd backend; npx vitest run tests/m1/migrations.test.ts` — Expected: PASS. *(User applies SQL migrations to Supabase SQL editor / CLI manually.)*

---

### Task 3: `httpOnly` Cookie Auth, `requireAuth`, `requireOrgRole` & Append-Only Audit Logger

**Files:**
- Create: `backend/src/modules/audit-log/auditLog.service.ts`
- Create: `backend/src/middleware/requireAuth.ts`
- Create: `backend/src/middleware/requireOrgRole.ts`
- Create: `backend/src/modules/auth/auth.schemas.ts`
- Create: `backend/src/modules/auth/auth.routes.ts`
- Create: `backend/src/modules/frameworks/framework.routes.ts`
- Modify: `backend/src/db/supabase.ts`
- Test: `backend/tests/m1/auth-rbac.test.ts`

**Interfaces:**
- Produces:
  - `supabaseAdmin` (`SUPABASE_SECRET_KEY`, bypasses RLS for verified server operations & Storage signed URLs) and `createSupabaseUserClient(accessToken?: string)` (`SUPABASE_PUBLISHABLE_KEY`, for `signUp`/`signInWithPassword`/`refreshSession` and user-scoped RLS queries; never pass `sb_secret_...` in a raw `Authorization: Bearer` header—update `/api/v1/health` to probe via `supabaseAdmin` or `apikey` header only)
  - `writeAuditLog(entry: { organizationId: string | null; actorUserId: string; entityType: string; entityId: string; action: string; before?: unknown; after?: unknown; ipAddress?: string }): Promise<void>`
  - `requireAuth: RequestHandler` — reads `req.cookies.assetra_access` (fallback `Authorization: Bearer` only for non-browser API testing), verifies with `supabase.auth.getUser(token)`, attaches `req.user = { id, email }`.
  - `requireOrgRole(allowedRoles: OrgRole[]): RequestHandler` — reads `:orgId`, queries `organization_members`, attaches `req.orgMembership = { organizationId, role, audienceTag }`, returns `403` if non-member or role disallowed.
  - Auth endpoints: `POST /api/v1/auth/register`, `POST /api/v1/auth/login` (sets `assetra_access` + `assetra_refresh` cookies), `POST /api/v1/auth/refresh` (rotates cookies), `POST /api/v1/auth/logout` (clears cookies), `GET /api/v1/auth/me`.
  - Framework endpoints: `GET /api/v1/frameworks`, `GET /api/v1/frameworks/:code/controls` (authenticated).

- [ ] **Step 1:** Implement `auditLog.service.ts`, `requireAuth.ts`, `requireOrgRole.ts`, and `auth.schemas.ts` + `auth.routes.ts` with `httpOnly`, `sameSite: "lax"`, `secure: ENV.NODE_ENV === "production"`, `path: "/"` cookies.
- [ ] **Step 2:** Implement `framework.routes.ts` returning active frameworks and controls joined with domains and requirements.
- [ ] **Step 3:** Write `backend/tests/m1/auth-rbac.test.ts` (mocking Supabase client) asserting:
  - `POST /api/v1/auth/login` sets `HttpOnly; SameSite=Lax` cookies `assetra_access` and `assetra_refresh` and does NOT expose raw tokens if cookie-only, or returns `{ user }` cleanly.
  - `requireAuth` rejects missing/invalid cookie with `401`.
  - `requireOrgRole(["org_admin"])` returns `403` for a user in Org A requesting Org B (`Review Focus #3`) and `403` for a `contributor` in Org A.
  - `requireOrgRole(["org_admin", "security_lead"])` allows `security_lead` and populates `req.orgMembership`.
- [ ] **Step 4:** Run `cd backend; npx vitest run tests/m1/auth-rbac.test.ts` — Expected: PASS.

---

### Task 4: Multi-Org Management & Copyable-Link Invite Flow

**Files:**
- Create: `backend/src/modules/organizations/org.schemas.ts`
- Create: `backend/src/modules/organizations/org.service.ts`
- Create: `backend/src/modules/organizations/org.routes.ts`
- Modify: `backend/src/index.ts` (mount Helmet, CORS with `credentials: true`, `cookie-parser`, `/api/v1/health`, `/api/v1/auth`, `/api/v1/orgs`, `/api/v1/invites`, `/api/v1/frameworks`, `errorHandler`)
- Test: `backend/tests/m1/organizations.test.ts`

**Interfaces:**
- Consumes: `requireAuth`, `requireOrgRole`, `validate`, `writeAuditLog`, `AppError`
- Produces:
  - `GET /api/v1/orgs` — lists orgs the authenticated user belongs to with their role.
  - `POST /api/v1/orgs` — creates a **brand-new** org (generates unique slug with random suffix on collision; never joins an existing org) and inserts creator as `org_admin`.
  - `GET /api/v1/orgs/:orgId/members` — any org member.
  - `POST /api/v1/orgs/:orgId/invites` — `org_admin` only; generates 32-byte random token, stores `sha256(token)` with `expires_at = now + 7d`, returns `{ inviteId, inviteUrl: "${ENV.APP_ORIGIN}/invites/${rawToken}", expiresAt }`.
  - `POST /api/v1/invites/:token/accept` — authenticated; matches `sha256(token)`, verifies `email` matches `req.user.email` (case-insensitive), verifies `!accepted_at` and `expires_at > now`, creates `organization_members` row (`409` if already a member), sets `accepted_at`.
  - `PATCH /api/v1/orgs/:orgId/members/:memberId` & `DELETE /api/v1/orgs/:orgId/members/:memberId` — `org_admin` only; refuses (`409 LAST_ORG_ADMIN`) if demoting/removing the last remaining `org_admin`.

- [ ] **Step 1:** Implement `org.schemas.ts`, `org.service.ts`, and `org.routes.ts` with audit logging on org create, invite create/accept, role change, and member removal.
- [ ] **Step 2:** Wire `backend/src/index.ts` with `helmet()`, `cors({ origin: ENV.APP_ORIGIN, credentials: true })`, `cookieParser()`, `express.json({ limit: "1mb" })`, versioned `/api/v1/*` routes, and `errorHandler` (export `createApp()` separately from `app.listen()` so Supertest can test without binding a port).
- [ ] **Step 3:** Write `backend/tests/m1/organizations.test.ts` covering:
  - **Review Focus #1:** Two users calling `POST /api/v1/orgs` with `{ name: "Acme Corp" }` create two distinct org IDs & slugs; User 2 is NOT added to User 1's org.
  - **Review Focus #2:** Accepting invite with wrong user email returns `403`; expired invite returns `410`; reusing accepted invite returns `410`.
  - **Review Focus #3:** Non-member calling `GET /api/v1/orgs/:orgId/members` returns `403`.
  - **Review Focus #4:** Demoting or deleting the sole `org_admin` returns `409` (`LAST_ORG_ADMIN`).
- [ ] **Step 4:** Run `cd backend; npx vitest run tests/m1/organizations.test.ts; npm run lint` — Expected: PASS, 0 TS errors.

---

### Task 5: Frontend Cookie Auth Client, Org Switcher, Members/Invite UI & Assetra Rebrand

**Files:**
- Create: `frontend/app/lib/apiClient.ts`
- Create: `frontend/app/context/OrgContext.tsx`
- Create: `frontend/app/invites/[token]/page.tsx`
- Create: `frontend/app/dashboard/page.tsx`
- Create: `frontend/app/org/members/page.tsx`
- Modify: `frontend/app/layout.tsx`, `frontend/app/page.tsx`, `frontend/app/auth/page.tsx`, `frontend/app/logout/page.tsx`, `frontend/app/components/Navbar.tsx`, `frontend/app/components/ProtectedRoute.tsx`, `frontend/app/lib/useRequireAuth.ts`
- Delete: `frontend/app/lib/api.ts`, `frontend/app/lib/auth.ts` (once all remaining references point to `apiClient.ts`)

**Interfaces:**
- Produces:
  - `apiFetch<T>(path: string, init?: RequestInit): Promise<T>` — prefixes `/api/v1`, sends `credentials: "include"`, retries once via `POST /api/v1/auth/refresh` on `401` (`Review Focus #5`), redirects to `/auth` if refresh fails; **zero `localStorage` JWT usage**.
  - `useOrg()` hook in `OrgContext.tsx`: `{ user, orgs, activeOrg, role, setActiveOrgId, refreshOrgs, loading }`.
  - Role-aware Assetra navigation: Dashboard, Assets, Assessments, Evidence, Auditor Queue (shown to `auditor`), POA&M, Quick Scan (`/check-url`), Org Members (`org_admin`), Manual.

- [ ] **Step 1:** Implement `frontend/app/lib/apiClient.ts` and `OrgContext.tsx` (wrap root layout so active org and session state hydrate via `GET /api/v1/auth/me` + `GET /api/v1/orgs`).
- [ ] **Step 2:** Update `/auth`, `/logout`, `ProtectedRoute`, `useRequireAuth`, `Navbar`, and landing `/` — unify branding to **Assetra**, remove dead `/forgot-password` link, and route post-login to `/dashboard`.
- [ ] **Step 3:** Build `/dashboard` (org onboarding empty-state with "Create Organization" form if `orgs.length === 0`, or org summary shell), `/org/members` (member list, role badge, invite creation modal with one-click Copy Invite Link button, role update & remove actions for `org_admin`), and `/invites/[token]` (accept invite flow, prompts login with redirect back if unauthenticated).
- [ ] **Step 4:** Verify `frontend` builds cleanly with zero TypeScript/lint errors:
  Run: `cd frontend; npm run build`
  Expected: `✓ Compiled successfully`, 0 broken imports to deleted legacy pages (`audit`, `admin`, `demoApi`, `user-dashboard`).
