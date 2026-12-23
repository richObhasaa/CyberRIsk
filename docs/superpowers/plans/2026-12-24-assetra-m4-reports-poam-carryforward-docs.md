# Assetra M4 — Gap Reports, Auto-Generated POA&M, Re-Audit Carry-Forward & Synchronized Docs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Complete the closed-loop audit lifecycle by wiring automatic POA&M generation on assessment finalization, one-click scan re-verification, Current-vs-Target Gap Reports with Assetra-branded PDF export, next-period carry-forward cloning, real role-aware dashboards, and fully synchronized OpenAPI (`swagger.yaml`) and in-app User Manual documentation.

**Architecture:** `backend/src/modules/poam/` hooks into M3's `finalize` transaction and M2's `scanner.service` + `scan.diff.ts` for closed-loop remediation verification; `backend/src/modules/reports/` serves deterministic Current-vs-Target gap reports (zero generic template strings); `assessment.service.ts` gains carry-forward cloning; Next.js hosts `/assessments/[id]/report`, `/poam`, real `/dashboard`, and updated `/user-manual`.

**Tech Stack:** TypeScript 5, Express 4, Zod, Supabase Postgres, Vitest + Supertest, Next.js 16, `jspdf`, `recharts` (or lightweight SVG radar/bar chart).

**Spec:**
- [2026-12-23-assetra-audit-platform-design.md](../specs/2026-12-23-assetra-audit-platform-design.md)
- [2026-12-23-assetra-core-features-detail.md](../specs/2026-12-23-assetra-core-features-detail.md) *(Feature 8 + M5 Future Work boundary)*

## Global Constraints
- **Requires M1, M2 & M3 Complete:** Integrates directly with M3's `finalize` flow, M2's `runPassiveScan` + `computeScanDiff`, and M1's RBAC (`org_admin` exclusively owns POA&M `accepted_risk` with mandatory `acceptance_reason`).
- **Deterministic Executive Summary:** Generated from actual domain gaps, conflict/override counts, and top High/Critical findings—zero LLM requirement and zero hardcoded placeholder text.
- **Per-Org AI Chatbot (`/bot`) Isolation:** Kept strictly as **Future Work (M5)**. Remove the legacy unauthenticated `/api/chatbot/*` routes and `/bot` AI-wrapper page from `main` (or hide behind a clean "Coming in M5" feature card—recommended: remove unauthenticated `/api/chatbot/*` routes completely so zero unauthenticated DeepSeek endpoints remain exposed!).
- **Docs Parity:** `backend/swagger.yaml`, `README.md`, and `frontend/app/user-manual/` must match 100% of `/api/v1/*` routes and the **Assetra** brand.
- **No Auto-Commit / No Auto-Docker.**

## Review Focus
1. **POA&M deduplication across re-audits:** Finalizing Period 2 when Period 1 already generated an `open` POA&M item for the same unresolved `(asset_id, finding_type)` or control gap must not create duplicate active POA&M rows. *(Tested in Task 1)*
2. **Risk acceptance RBAC enforcement:** Attempting to set `status = 'accepted_risk'` as an `auditor`, `security_lead`, or `contributor`—or as `org_admin` without a non-empty `acceptance_reason`—must return `403` / `422`. *(Tested in Task 1)*
3. **One-click POA&M re-verify when finding still persists:** Clicking `POST /poam/:poamId/reverify` when the fresh scan STILL detects the same finding must keep status at `in_progress` (or `open`) and return `{ verified: false, remainingFinding }`—never falsely marking `remediated`. *(Tested in Task 1)*
4. **Carry-forward skips retired assets & expired evidence:** Creating Period 2 with `carry_from_assessment_id = Period_1.id` must exclude `retired` assets and exclude `evidence_artifacts` where `expires_at < period_2.period_end` (or `auditor_status === 'rejected'`), returning the list of `expiredEvidenceSkipped` for the UI banner. *(Tested in Task 2)*
5. **Zero unauthenticated legacy routes left open:** Calling legacy `/api/url/audit`, `/api/chatbot/chat`, `/api/chatbot/upload`, or `/api/assessment/create-organization` must return `404 Route not found`. *(Tested in Task 4)*

---

## File Structure

- **Backend POA&M, Reports & Carry-Forward (Create / Modify):**
  - `backend/src/modules/poam/poam.schemas.ts`
  - `backend/src/modules/poam/poam.service.ts`
  - `backend/src/modules/poam/poam.routes.ts`
  - `backend/src/modules/reports/report.service.ts`
  - `backend/src/modules/reports/report.routes.ts`
  - `backend/src/modules/assessments/assessment.service.ts` (wire `generatePoamForFinalizedAssessment` + `carryForwardFromAssessment`)
  - `backend/src/index.ts` (mount `/api/v1/orgs/:orgId/poam`, `/api/v1/orgs/:orgId/assessments/:id/report`, `/api/v1/orgs/:orgId/dashboard`; remove legacy `/api/chatbot/*` & `backend/src/auth/chatbot.routes.ts`)
- **Frontend Reports, POA&M & Live Dashboard (Create / Modify):**
  - `frontend/app/assessments/[id]/report/page.tsx`
  - `frontend/app/poam/page.tsx`
  - `frontend/app/dashboard/page.tsx` (upgrade from M1 shell to live metrics, open POA&M, recent scans, and active audits)
  - `frontend/app/lib/pdf.ts` (Assetra-branded executive gap + POA&M PDF generator)
  - *(Remove legacy `frontend/app/bot/page.tsx` and `frontend/app/components/ChatbotInterface.tsx` until M5)*
- **Synchronized Documentation (Modify):**
  - `backend/swagger.yaml` (full OpenAPI 3.0.3 for `/api/v1/*`)
  - `frontend/app/user-manual/page.tsx` (rewrite for Assetra)
  - `README.md` (Assetra overview, local setup, migration/seed instructions, architecture summary)

---

### Task 1: Auto-Generated POA&M Service, Risk Acceptance & Closed-Loop Re-Scan Verification

**Files:**
- Create: `backend/src/modules/poam/poam.schemas.ts`
- Create: `backend/src/modules/poam/poam.service.ts`
- Create: `backend/src/modules/poam/poam.routes.ts`
- Modify: `backend/src/modules/assessments/assessment.service.ts` (call `generatePoamOnFinalize` inside `finalize`)
- Modify: `backend/src/index.ts` (mount `/api/v1/orgs/:orgId/poam`)
- Test: `backend/tests/m4/poam.test.ts`

**Interfaces:**
- Consumes: `runPassiveScan`, `computeScanDiff`, `requireOrgRole`, `writeAuditLog`, `AppError`
- Produces:
  - `generatePoamOnFinalize(assessmentId: string, orgId: string): Promise<{ createdCount: number; skippedDuplicates: number }>` — creates deduplicated `poam_items` for (a) every applicable control with `effective_maturity < target_maturity` (priority from residual risk tier) and (b) every open `high`/`critical` `asset_scan_findings` on in-scope assets.
  - `GET /api/v1/orgs/:orgId/poam` (filters: `status`, `priority`, `owner_user_id`, `assessment_id`).
  - `PATCH /api/v1/orgs/:orgId/poam/:poamId` — updates `owner_user_id`, `due_date`, `status`:
    - `open`/`in_progress`/`pending_reverify`: `org_admin`, `security_lead`, or assigned `contributor`.
    - `remediated`: `auditor` only (for manual control POA&M items).
    - `accepted_risk`: **`org_admin` ONLY** with `acceptance_reason.trim().length >= 15`; records `accepted_by` + `audit_logs`.
  - `POST /api/v1/orgs/:orgId/poam/:poamId/reverify` — triggers fresh scan on linked `asset_id`; if linked `finding_type` is absent in current scan (`resolved_findings`), auto-transitions item to `remediated` and saves `reverified_scan_id`.

- [ ] **Step 1:** Implement `poam.schemas.ts`, `poam.service.ts`, and `poam.routes.ts`, and hook `generatePoamOnFinalize` into `assessment.service.ts`.
- [ ] **Step 2:** Write `backend/tests/m4/poam.test.ts` asserting:
  - **Review Focus #1:** Finalizing Period 1 generates POA&M items for control gaps & High/Critical scan findings; finalizing Period 2 with the same unresolved gap does NOT create duplicate active `poam_items`.
  - **Review Focus #2:** `auditor` or `security_lead` attempting `status = 'accepted_risk'` gets `403`; `org_admin` with empty `acceptance_reason` gets `422`; `org_admin` with valid reason succeeds and writes `audit_logs`.
  - **Review Focus #3:** `POST /reverify` when the finding still appears keeps item `in_progress` (`verified: false`); when the finding disappears, transitions to `remediated` with `reverified_scan_id`.
- [ ] **Step 3:** Run `cd backend; npx vitest run tests/m4/poam.test.ts` — Expected: PASS.

---

### Task 2: Deterministic Gap Report API, Live Dashboard Endpoint & Re-Audit Carry-Forward

**Files:**
- Create: `backend/src/modules/reports/report.service.ts`
- Create: `backend/src/modules/reports/report.routes.ts`
- Modify: `backend/src/modules/assessments/assessment.service.ts` (implement `carry_from_assessment_id` logic on `POST /assessments`)
- Modify: `backend/src/index.ts` (mount report & dashboard endpoints; remove legacy `/api/chatbot/*` router)
- Delete: `backend/src/auth/chatbot.routes.ts`, `backend/chatbot/**`
- Test: `backend/tests/m4/reports-and-carryforward.test.ts`

**Interfaces:**
- Consumes: `evaluateControlRules`, `calculateControlRisk`, `aggregateDomainResults`, `requireOrgRole`
- Produces:
  - `GET /api/v1/orgs/:orgId/assessments/:id/report` — returns frozen `assessment`, `domains` (`assessment_domain_results` with Current vs. Target & maturity gap across all 6 CSF 2.0 functions), `assetSnapshots`, `conflictsAndOverrides`, `poamItems`, and a deterministic `executiveSummary` built from the real top 3 weakest domains, open High/Critical findings, and residual risk tier.
  - `GET /api/v1/orgs/:orgId/dashboard` — returns real org counts (active assets, latest scan avg, active/finalized assessments, open POA&M by priority, pending auditor reviews, recent scans).
  - `POST /api/v1/orgs/:orgId/assessments` with `carry_from_assessment_id` — clones scoping, active (non-retired) in-scope assets, `claimed_maturity`, `contributor_note`, `target_maturity`, `is_applicable`, and only fresh non-rejected evidence (`expires_at >= new_period_end`); re-evaluates rules against latest scans and returns `{ assessment, carryForwardSummary: { clonedControls, skippedRetiredAssets, expiredEvidenceSkipped } }`.

- [ ] **Step 1:** Implement `report.service.ts` + `report.routes.ts` and the org dashboard summary endpoint.
- [ ] **Step 2:** Add `carry_from_assessment_id` cloning inside `assessment.service.ts`.
- [ ] **Step 3:** Remove unauthenticated legacy `backend/src/auth/chatbot.routes.ts` and remaining `backend/chatbot/**` files from `main` (M5 Future Work starts clean with tenant-isolated `/api/v1/orgs/:orgId/copilot`).
- [ ] **Step 4:** Write `backend/tests/m4/reports-and-carryforward.test.ts` asserting:
  - **Review Focus #4:** Carry-forward skips retired assets, skips expired/rejected evidence, links fresh evidence, and reports `expiredEvidenceSkipped`.
  - Report endpoint returns exact 6-domain Current-vs-Target gaps and deterministic executive summary citing actual failing domains/findings.
  - **Review Focus #5:** Requests to `/api/url/audit`, `/api/chatbot/chat`, `/api/chatbot/upload`, and `/api/assessment/create-organization` all return `404`.
- [ ] **Step 5:** Run `cd backend; npx vitest run tests/m4/; npm run lint` — Expected: PASS, 0 TS errors.

---

### Task 3: Frontend Gap Report + PDF Export, POA&M Tracker & Live Role-Aware Dashboard

**Files:**
- Create: `frontend/app/assessments/[id]/report/page.tsx`
- Create: `frontend/app/poam/page.tsx`
- Modify: `frontend/app/dashboard/page.tsx`
- Modify: `frontend/app/assessments/page.tsx` (add "Carry Forward from Previous Finalized Audit" option + "Needs Fresh Evidence" banner)
- Modify: `frontend/app/lib/pdf.ts`
- Delete: `frontend/app/bot/page.tsx`, `frontend/app/components/ChatbotInterface.tsx` (cleanly deferred to M5)

**Interfaces:**
- Consumes: M4 `/report`, `/poam`, `/poam/:id/reverify`, `/dashboard`, and carry-forward response from `POST /assessments`.
- Produces:
  - `/assessments/[id]/report`: 6-function Current-vs-Target chart, overall risk tier & maturity gap cards, frozen asset snapshot table, conflicts/auditor overrides log, POA&M action table, and **Download Assetra PDF Report** button.
  - `/poam`: Filterable remediation tracker (status, priority, owner), inline status/owner/due-date editors, **"Re-Scan & Verify"** button for scan-backed items, and **"Accept Risk"** modal (`org_admin` only, ≥15-char rationale).
  - `/dashboard`: Live role-aware overview backed by `/api/v1/orgs/:orgId/dashboard` (plus quick link to `/auditor` for `auditor` members).

- [ ] **Step 1:** Build `/assessments/[id]/report` and rewrite `frontend/app/lib/pdf.ts` to export an **Assetra**-branded executive report PDF from real report JSON.
- [ ] **Step 2:** Build `/poam` tracker with re-scan verification feedback and `org_admin`-only Risk Acceptance modal; wire live `/dashboard` metrics and carry-forward creation option in `/assessments`.
- [ ] **Step 3:** Remove legacy `/bot` wrapper page and remove `/bot` link from `Navbar.tsx` (cleanly scoped for M5).
- [ ] **Step 4:** Run `cd frontend; npm run build` — Expected: `✓ Compiled successfully`.

---

### Task 4: Synchronized OpenAPI Spec (`swagger.yaml`), Assetra User Manual & README

**Files:**
- Modify: `backend/swagger.yaml`
- Modify: `frontend/app/user-manual/page.tsx`
- Delete: `frontend/app/components/FillingFormsSection.tsx` (legacy OWASP manual component)
- Modify: `README.md`
- Test: `backend/tests/m4/docs-parity.test.ts`

**Interfaces:**
- Produces: 100% route parity between `backend/swagger.yaml` (`/api/v1/*`) and mounted Express routes; accurate **Assetra** User Manual documenting multi-org RBAC, Asset Registry + DNS domain verification, passive scanning, Evidence Vault, 6-function NIST CSF 2.0 workspace, Auditor Review, and POA&M.

- [ ] **Step 1:** Rewrite `backend/swagger.yaml` to document every `/api/v1/*` route, cookie auth (`CookieAuth`), request/response schemas, and error codes (`401`, `403`, `409`, `422`).
- [ ] **Step 2:** Rewrite `frontend/app/user-manual/page.tsx` and `README.md` for **Assetra** (local dev instructions, Supabase migration/seed run order, env vars, architecture overview, and M5 Future Work note).
- [ ] **Step 3:** Write `backend/tests/m4/docs-parity.test.ts` verifying `backend/swagger.yaml` contains all `/api/v1/` route groups (`auth`, `orgs`, `domains`, `assets`, `scanner`, `evidence`, `frameworks`, `assessments`, `auditor`, `poam`, `dashboard`) and contains zero occurrences of `"CyberRisk"`.
- [ ] **Step 4:** Run full verification across both packages:
  - `cd backend; npx vitest run; npm run lint; npm run build`
  - `cd frontend; npm run build`
  - Expected: 100% tests PASS, both builds PASS with 0 errors.
