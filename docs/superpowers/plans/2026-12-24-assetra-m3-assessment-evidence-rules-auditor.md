# Assetra M3 — Unified Assessment Workspace, Evidence Vault, Deterministic Rules Engine & Auditor Queue Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement the reusable Org Evidence Vault (magic-byte validation + SHA-256 + signed URLs + finalization lock), the pure deterministic verification & SP 800-30 risk engine (`R1–R5`), the unified auto-saved 6-function NIST CSF 2.0 assessment workspace with progressive scoping, and the independent Auditor Review Queue enforcing strict Separation of Duties.

**Architecture:** Pure deterministic logic lives in `backend/src/engine/rules.engine.ts` and `backend/src/engine/risk.engine.ts` (zero I/O); `modules/evidence` manages private Supabase Storage uploads & verification; `modules/assessments` enforces the `draft → submitted → revision_required → finalized` state machine, asset/evidence snapshots, and `assessment_editors` SoD ledger; Next.js hosts `/evidence`, `/assessments`, `/assessments/[id]`, and `/auditor`.

**Tech Stack:** TypeScript 5, Express 4, Multer (memory storage, 10 MB cap), Node `crypto` (SHA-256), Supabase Postgres + Private Storage Bucket (`evidence-vault`), Zod, Vitest + Supertest, Next.js 16.

**Spec:**
- [2026-12-23-assetra-audit-platform-design.md](../specs/2026-12-23-assetra-audit-platform-design.md)
- [2026-12-23-assetra-core-features-detail.md](../specs/2026-12-23-assetra-core-features-detail.md) *(Features 4, 5, 6 & 7)*

## Global Constraints
- **Requires M1 & M2 Complete:** Builds on `controls` (`applicable_asset_types`, `scoping_tags`, `rubric_json`), `organization_assets`, `asset_scans`, `asset_scan_findings`, `requireOrgRole`, and `writeAuditLog`.
- **Pure Deterministic Engine:** `rules.engine.ts` and `risk.engine.ts` have zero DB/HTTP/LLM calls.
- **Exact Rule Values (Feature 6):**
  - `R2` Stale: `expires_at < assessment.period_end`
  - `R3` Soft Gate (`UNVERIFIED_CLAIM`): `claimed >= 3` with zero fresh non-rejected evidence and no passing linked scan → cap `effective_maturity <= 2.5`
  - `R4` Contradiction (`EVIDENCE_CONFLICT`): `claimed >= 4` + in-scope High-CIA asset has open `high`/`critical` scan finding mapped to control → cap `effective_maturity <= 2.0`
  - `R5` Auditor Override: requires `auditor_override_reason.trim().length >= 15`
  - Risk math: `residual_score = inherent_score * (1 - (effective_maturity / 5) * 0.85)` (never 0.00 at Maturity 5); Tiers `<=5 LOW`, `<=10 MEDIUM`, `<=15 HIGH`, `>15 CRITICAL`.
- **Strict Separation of Duties:** Any user recorded in `assessment_editors` (created, scoped, edited any control, or submitted) is forbidden (`403 SEPARATION_OF_DUTIES_VIOLATION`) from reviewing or finalizing that assessment.
- **No Auto-Commit / No Auto-Docker.**

## Review Focus
1. **Spoofed file extension upload:** Uploading a `.pdf` whose magic bytes are actually an executable (`MZ`) or HTML (`<script>`) must fail with `422 INVALID_FILE_SIGNATURE` before touching Supabase Storage. *(Tested in Task 2)*
2. **Historical SoD bypass via second editor:** User A edits Control 1, then User B edits Control 1 (overwriting `last_edited_by`), then User A attempts to review/finalize as an auditor—`assessment_editors` must still block User A with `403 SEPARATION_OF_DUTIES_VIOLATION`. *(Tested in Task 3)*
3. **Finalization with `pending` evidence on Maturity ≥ 3:** Calling `POST /finalize` when a control claims Maturity `3` backed only by an unverified (`pending`) evidence artifact must fail with `409 UNVERIFIED_EVIDENCE_PENDING`. *(Tested in Task 3)*
4. **Partial unlock guard during `revision_required`:** When an assessment is in `revision_required`, attempting `PUT /controls/:controlId` on an already-`approved` control (or modifying scoping/assets) must return `409 CONTROL_LOCKED_IN_REVISION`; editing a flagged `revision_required` control must succeed. *(Tested in Task 3)*
5. **Post-finalization immutability:** Attempting to edit a control, re-run summary, or delete an evidence file referenced by a `finalized` assessment must return `409 ASSESSMENT_LOCKED` / `409 EVIDENCE_LOCKED`. *(Tested in Task 2 & Task 3)*

---

## File Structure

- **Backend Pure Engine (Create):**
  - `backend/src/engine/rules.engine.ts`
  - `backend/src/engine/risk.engine.ts`
- **Backend Evidence Vault (Create):**
  - `backend/src/modules/evidence/magicBytes.ts`
  - `backend/src/modules/evidence/evidence.schemas.ts`
  - `backend/src/modules/evidence/evidence.service.ts`
  - `backend/src/modules/evidence/evidence.routes.ts`
- **Backend Assessments & Auditor Review (Create / Delete Legacy):**
  - `backend/src/modules/assessments/assessment.schemas.ts`
  - `backend/src/modules/assessments/assessment.service.ts`
  - `backend/src/modules/assessments/assessment.routes.ts`
  - *(Delete legacy `backend/src/assessment/**` and `backend/src/auth/verifyAssessment.ts`, `requireApprovalRole.ts`, `auth.routes.ts` once replaced)*
- **Frontend Workspaces (Create / Modify):**
  - `frontend/app/evidence/page.tsx`
  - `frontend/app/assessments/page.tsx`
  - `frontend/app/assessments/[id]/page.tsx`
  - `frontend/app/assessments/[id]/components/ScopingPanel.tsx`
  - `frontend/app/assessments/[id]/components/ControlCard.tsx`
  - `frontend/app/assessments/[id]/components/EvidencePickerDrawer.tsx`
  - `frontend/app/auditor/page.tsx`
  - `frontend/app/auditor/[assessmentId]/page.tsx`
  - *(Delete legacy `frontend/app/assessment/**` once replaced)*

---

### Task 1: Pure Deterministic Verification Rules (`rules.engine.ts`) & SP 800-30 Risk Engine (`risk.engine.ts`)

**Files:**
- Create: `backend/src/engine/rules.engine.ts`
- Create: `backend/src/engine/risk.engine.ts`
- Test: `backend/tests/m3/engine.test.ts`

**Interfaces:**
- Produces:
  - `evaluateControlRules(input: ControlRuleInput): RuleEvaluationResult` — executes R1 → R2 → R3 → R4 → R5 in exact priority order, returning `{ flags, effectiveMaturity, overridden }`.
  - `isPassingLinkedScan(input: { applicableAssetTypes: string[]; inScopeAssets: AssetScanContext[]; controlCode: string; periodStart: string; isDraft: boolean; now: Date }): boolean` — returns `true` iff ≥1 scannable matching asset exists and every matching asset has a fresh scan with zero open `high`/`critical` findings on `controlCode`.
  - `calculateControlRisk(input: { applicableAssetTypes: string[]; inScopeAssets: AssetImpactContext[]; openFindingsForControl: Array<{ severity: Severity }>; baseLikelihood: number; effectiveMaturity: number | null }): ControlRiskResult` — computes `{ inherentImpact, inherentLikelihood, inherentScore, controlEffectiveness, residualScore, riskTier }`.
  - `aggregateDomainResults(controls: EvaluatedControl[]): DomainRollupResult[]` & `aggregateAssessmentSummary(domains: DomainRollupResult[])` — weighted averages excluding `is_applicable === false`, computing `maturityGap = max(0, avgTarget - avgEffective)`.

- [ ] **Step 1:** Implement `backend/src/engine/rules.engine.ts` (all 5 rules R1–R5 + `isPassingLinkedScan`).
- [ ] **Step 2:** Implement `backend/src/engine/risk.engine.ts` (asset-driven impact, exposure-adjusted likelihood `+1.5/+1.0/+0.5` capped at `5.0`, max `85%` residual reduction, risk tiers, weighted domain & overall rollups).
- [ ] **Step 3:** Write `backend/tests/m3/engine.test.ts` testing every rule branch and boundary value:
  - R1 (`is_applicable=false` → `effectiveMaturity: null`, excluded from domain rollups).
  - R2 (`expires_at < period_end` adds `STALE_EVIDENCE` and does not satisfy R3).
  - R3 (`claimed=4`, no evidence, no passing scan → `UNVERIFIED_CLAIM`, `effectiveMaturity=2.5`; with fresh scan having only `Low` `CAA_MISSING` → passes R3, no flag).
  - R4 (`claimed=4`, High-CIA asset has open `High` finding on `CTRL-ENC-TRANSIT` → `EVIDENCE_CONFLICT`, `effectiveMaturity=2.0`; Low-CIA asset does NOT trigger R4).
  - R5 (`auditor_override_maturity=4`, 14-char reason rejected; 15+ char reason overrides cap while preserving conflict badge + `overridden=true`).
  - Risk math: `inherent=20`, `effectiveMaturity=5` → `residual=3.00` (not `0.00`), tier `LOW`; `inherent=20`, `effectiveMaturity=2` → `residual=13.20`, tier `HIGH`.
- [ ] **Step 4:** Run `cd backend; npx vitest run tests/m3/engine.test.ts` — Expected: PASS.

---

### Task 2: Reusable Org Evidence Vault (`modules/evidence`)

**Files:**
- Create: `backend/src/modules/evidence/magicBytes.ts`
- Create: `backend/src/modules/evidence/evidence.schemas.ts`
- Create: `backend/src/modules/evidence/evidence.service.ts`
- Create: `backend/src/modules/evidence/evidence.routes.ts`
- Modify: `backend/src/index.ts` (mount `/api/v1/orgs/:orgId/evidence`)
- Test: `backend/tests/m3/evidence.test.ts`

**Interfaces:**
- Consumes: `requireAuth`, `requireOrgRole`, `writeAuditLog`, `AppError`, Supabase Storage private bucket `evidence-vault`
- Produces:
  - `detectVerifiedFileType(buf: Buffer): { ext: "pdf" | "png" | "jpg" | "docx" | "txt"; mime: string } | null` — verifies magic bytes (`%PDF`, `\x89PNG`, `\xFF\xD8\xFF`, `PK\x03\x04` for DOCX, or strict UTF-8 printable text with no null bytes).
  - `GET /api/v1/orgs/:orgId/evidence` — lists vault artifacts with expiry status and linked control counts.
  - `POST /api/v1/orgs/:orgId/evidence` — `org_admin`/`security_lead`/`contributor`; Multer memory buffer (10 MB cap), magic-byte check, SHA-256 hash, defaults `expires_at = evidence_date + 365d`, uploads to `org/${orgId}/evidence/${id}.${ext}`.
  - `GET /api/v1/orgs/:orgId/evidence/:evidenceId/download` — returns 5-minute signed URL.
  - `PATCH /api/v1/orgs/:orgId/evidence/:evidenceId/verify` — `auditor` only; sets `auditor_status` (`verified` | `rejected`, requires `auditor_note` when `rejected`), recomputes rules on any linked `draft`/`submitted` controls, writes `audit_logs`.
  - `DELETE /api/v1/orgs/:orgId/evidence/:evidenceId` — `org_admin`/`security_lead`; returns `409 EVIDENCE_LOCKED` if referenced by any `finalized` assessment.

- [ ] **Step 1:** Implement `magicBytes.ts`, `evidence.schemas.ts`, `evidence.service.ts`, and `evidence.routes.ts`.
- [ ] **Step 2:** Write `backend/tests/m3/evidence.test.ts` asserting:
  - **Review Focus #1:** Buffer starting with `MZ` or `<script>` named `policy.pdf` returns `422 INVALID_FILE_SIGNATURE`; valid `%PDF-1.7` buffer succeeds and stores exact `sha256_hash`.
  - Only `auditor` can call `PATCH .../verify`; `contributor` receives `403`; rejecting without `auditor_note` returns `422`.
  - **Review Focus #5:** Deleting evidence referenced by a `finalized` assessment returns `409 EVIDENCE_LOCKED`.
- [ ] **Step 3:** Run `cd backend; npx vitest run tests/m3/evidence.test.ts` — Expected: PASS.

---

### Task 3: Unified Assessments API, State Machine, Snapshots & Auditor Review Queue

**Files:**
- Create: `backend/src/modules/assessments/assessment.schemas.ts`
- Create: `backend/src/modules/assessments/assessment.service.ts`
- Create: `backend/src/modules/assessments/assessment.routes.ts`
- Modify: `backend/src/index.ts` (mount `/api/v1/orgs/:orgId/assessments` & `/api/v1/auditor/queue`)
- Delete: `backend/src/assessment/**`, `backend/src/auth/verifyAssessment.ts`, `backend/src/auth/requireApprovalRole.ts`, `backend/src/auth/auth.routes.ts`
- Test: `backend/tests/m3/assessments-workflow.test.ts`

**Interfaces:**
- Consumes: `evaluateControlRules`, `isPassingLinkedScan`, `calculateControlRisk`, `aggregateDomainResults`, `aggregateAssessmentSummary`, `requireOrgRole`, `writeAuditLog`
- Produces:
  - `GET /api/v1/orgs/:orgId/assessments`, `POST /api/v1/orgs/:orgId/assessments` (validates period overlap per org+framework, seeds `control_assessments` from active framework controls, records creator in `assessment_editors`).
  - `GET /api/v1/orgs/:orgId/assessments/:id` (returns assessment, domain progress, controls with rubric/findings/linked evidence, in-scope assets).
  - `PATCH /api/v1/orgs/:orgId/assessments/:id/scoping` (`org_admin`/`security_lead`; updates `scoping_answers_json`, in-scope assets, auto-toggles `is_applicable` from `scoping_tags`, records editor).
  - `PUT /api/v1/orgs/:orgId/assessments/:id/controls/:controlId` (auto-save endpoint; enforces `contributor` audience/assignment check, enforces partial lock during `revision_required`, records editor in `assessment_editors`, runs `rules.engine` + `risk.engine`, persists `effective_maturity`, `flags_json`, `residual_score`).
  - `POST /api/v1/orgs/:orgId/assessments/:id/controls/:controlId/evidence` & `DELETE .../evidence/:evidenceId` (links/unlinks vault artifact and re-evaluates rules).
  - `POST /api/v1/orgs/:orgId/assessments/:id/submit` (`org_admin`/`security_lead`; verifies every applicable control has `claimed_maturity` and every `N/A` has `na_justification`; freezes `assessment_asset_snapshots`; transitions `draft`/`revision_required` → `submitted`; records submitter in `assessment_editors`).
  - `GET /api/v1/auditor/queue` (lists `submitted` assessments across all orgs where `req.user` has `role = 'auditor'`, ordered by conflict/unverified counts).
  - `POST /api/v1/orgs/:orgId/assessments/:id/review` (`auditor` + SoD check against `assessment_editors`; updates per-control `auditor_review_status`, `auditor_comment`, optional R5 override; transitions to `revision_required` when requested).
  - `POST /api/v1/orgs/:orgId/assessments/:id/finalize` (`auditor` + SoD check; enforces all 4 finalization preconditions from Feature 7.1, freezes `evidence_snapshot_json` + `assessment_domain_results` + `assessments` summary, locks assessment permanently; invokes POA&M generation hook wired in M4).

- [ ] **Step 1:** Implement `assessment.schemas.ts`, `assessment.service.ts`, and `assessment.routes.ts`, removing legacy `backend/src/assessment/**` and old auth files.
- [ ] **Step 2:** Write `backend/tests/m3/assessments-workflow.test.ts` asserting:
  - **Review Focus #2:** User A edits Control 1, User B edits Control 1, then User A attempts `review` or `finalize` → `403 SEPARATION_OF_DUTIES_VIOLATION`.
  - **Review Focus #3:** `POST /finalize` with a Maturity 3 control linked only to `pending` evidence returns `409 UNVERIFIED_EVIDENCE_PENDING`; verifying that evidence unblocks finalization.
  - **Review Focus #4:** During `revision_required`, editing an `approved` control or calling `/scoping` returns `409 CONTROL_LOCKED_IN_REVISION`, while editing a `revision_required` control succeeds.
  - **Review Focus #5:** Editing any control after `finalized` returns `409 ASSESSMENT_LOCKED`; `evidence_snapshot_json` is populated on finalization.
  - `EVIDENCE_CONFLICT` blocks finalization until re-scanned clean or auditor explicitly accepts cap / records ≥15-char R5 override.
- [ ] **Step 3:** Run `cd backend; npx vitest run tests/m3/; npm run lint` — Expected: all M3 tests PASS, 0 TS errors.

---

### Task 4: Frontend Unified 6-Function Assessment Workspace & Org Evidence Vault

**Files:**
- Create: `frontend/app/evidence/page.tsx`
- Create: `frontend/app/assessments/page.tsx`
- Create: `frontend/app/assessments/[id]/page.tsx`
- Create: `frontend/app/assessments/[id]/components/ScopingPanel.tsx`
- Create: `frontend/app/assessments/[id]/components/ControlCard.tsx`
- Create: `frontend/app/assessments/[id]/components/EvidencePickerDrawer.tsx`
- Delete: `frontend/app/assessment/**`

**Interfaces:**
- Consumes: `apiFetch`, `useOrg`, M3 Evidence & Assessment APIs
- Produces:
  - `/evidence`: Org Evidence Vault list, drag-and-drop upload (PDF/PNG/JPG/DOCX/TXT ≤ 10 MB with `doc_type`, `evidence_date`, `expires_at`), status/expiry pills, signed-URL download, auditor Verify/Reject actions.
  - `/assessments`: List of org assessments with status/risk badges + "New Assessment" modal (framework, period, default target maturity).
  - `/assessments/[id]`: Collapsible `ScopingPanel` (in-scope active assets + "Scan All Web Assets" + 6 scoping toggles) + non-linear 6-function sidebar (`GV`, `ID`, `PR`, `DE`, `RS`, `RC` with live completion & conflict counters + role filter pills `All | My Assigned | Technical | Governance | Business`) + `ControlCard` (5 plain-English maturity cards + `N/A` + debounced 500ms auto-save indicator + inline asset scan findings/conflict banner + `EvidencePickerDrawer`) + Submit button.

- [ ] **Step 1:** Build `/evidence` vault UI with upload form, magic-byte error display, signed URL download, and auditor verify/reject controls.
- [ ] **Step 2:** Build `/assessments` list + creation modal and `/assessments/[id]` workspace with `ScopingPanel`, `ControlCard`, and `EvidencePickerDrawer`; remove legacy `frontend/app/assessment/**`.
- [ ] **Step 3:** Verify `cd frontend; npm run build` — Expected: `✓ Compiled successfully`.

---

### Task 5: Frontend Independent Auditor Review Queue (`/auditor`)

**Files:**
- Create: `frontend/app/auditor/page.tsx`
- Create: `frontend/app/auditor/[assessmentId]/page.tsx`

**Interfaces:**
- Consumes: `GET /api/v1/auditor/queue`, `GET /api/v1/orgs/:orgId/assessments/:id`, `PATCH /api/v1/orgs/:orgId/evidence/:evidenceId/verify`, `POST .../review`, `POST .../finalize`
- Produces:
  - `/auditor`: Cross-org queue of `submitted` assessments sorted by conflicts/unverified claims.
  - `/auditor/[assessmentId]`: Split review view with flag filter pills (`All | Conflicts | Unverified | Stale`), claimed vs. effective maturity diff, inline evidence download + Verify/Reject buttons, R5 Override Maturity + ≥15-char Justification form, Request Revision action, and Approve & Finalize confirmation drawer with `auditor_summary`.

- [ ] **Step 1:** Build `/auditor` queue page and `/auditor/[assessmentId]` split review UI with clear display of any blocking finalization preconditions returned by the backend.
- [ ] **Step 2:** Run `cd frontend; npm run build` and `cd backend; npx vitest run` — Expected: full backend test suite PASS and frontend build PASS.
