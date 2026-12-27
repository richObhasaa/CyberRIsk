# M3 Task 3 Brief — Unified Assessments API, State Machine, Snapshots & Auditor Review Queue

## Global Constraints
- **Brand:** **Assetra** everywhere.
- **Strict Separation of Duties (SoD):** Every create, scoping change, asset-scope change, control answer edit, evidence link/unlink, and submit records `(assessment_id, user_id, first_action)` in `assessment_editors` (`ON CONFLICT DO NOTHING`). Any user in `assessment_editors` attempting `POST /review` or `POST /finalize` MUST fail with `403 SEPARATION_OF_DUTIES_VIOLATION`.
- **State Machine Invariants:**
  - `draft -> submitted`: all applicable controls have `claimed_maturity` (1..5), all `is_applicable=false` controls have non-empty `na_justification`; freezes `assessment_asset_snapshots`.
  - `submitted -> revision_required`: `auditor` only (SoD checked); requires >= 1 control marked `revision_required` with non-empty `auditor_comment`. **Partial unlock:** ONLY controls marked `revision_required` may be edited during `revision_required`; editing an `approved` control or modifying scoping/assets returns `409 CONTROL_LOCKED_IN_REVISION`.
  - `revision_required -> submitted`: `org_admin`/`security_lead`; re-evaluates rules & refreshes scan refs on unlocked controls.
  - `submitted -> finalized`: `auditor` only (SoD checked); enforces 4 strict preconditions:
    1. Zero controls with `auditor_review_status === "revision_required"` (`409 REVISION_CONTROLS_OPEN`).
    2. Every control with `"EVIDENCE_CONFLICT"` in `flags_json` must either have been resolved by re-scan OR explicitly handled by auditor (`auditor_review_status === "approved"` accepting the 2.0 cap, OR valid R5 `auditor_override_maturity` + >=15-char `auditor_override_reason`) (`409 UNRESOLVED_EVIDENCE_CONFLICTS`).
    3. Every linked evidence artifact backing a control with `claimed_maturity >= 3` must have `auditor_status === "verified"` (none `pending` or `rejected`) (`409 UNVERIFIED_EVIDENCE_PENDING`).
    4. Unflagged controls with `claimed_maturity <= 2` or verified evidence may remain `pending` (review-by-exception) and are implicitly accepted on finalization.
    - Freezes `evidence_snapshot_json` on every `control_assessments`, recomputes & upserts `assessment_domain_results`, updates `assessments` summary fields (`overall_maturity`, `overall_residual_risk`, `overall_risk_tier`, `finalized_by`, `finalized_at`, `status: "finalized"`), writes `audit_logs`, and invokes optional `onAssessmentFinalized` hook (for M4 POA&M auto-generation).
  - **Post-finalization lock:** Any write to controls, scoping, evidence links, submit, or review on a `finalized` assessment returns `409 ASSESSMENT_LOCKED`.
- **Delete Legacy:** Delete `backend/src/assessment/` (entire folder) and old `backend/src/auth/verifyAssessment.ts`, `backend/src/auth/requireApprovalRole.ts`, `backend/src/auth/auth.routes.ts`.
- **No Auto-Commit / No Auto-Docker / No Subagents.**

## Consumed Interfaces (from M1, M2, M3 Tasks 1 & 2)
- `evaluateControlRules`, `isPassingLinkedScan`, `ControlRuleInput`, `AssetScanContext`, `LinkedEvidenceContext` from `../../engine/rules.engine`
- `calculateControlRisk`, `aggregateDomainResults`, `aggregateAssessmentSummary` from `../../engine/risk.engine`
- `evidenceRouter`, `registerEvidenceVerifiedHook` from `../evidence/evidence.routes` / `../evidence/evidence.service`
- `requireAuth`, `requireOrgRole`, `validate`, `AppError`, `writeAuditLog`, `supabaseAdmin`

## Files
- **Create:**
  - `backend/src/modules/assessments/assessment.schemas.ts`
  - `backend/src/modules/assessments/assessment.service.ts`
  - `backend/src/modules/assessments/assessment.routes.ts` (exports `assessmentRouter` mounted at `/api/v1/orgs/:orgId/assessments` AND `auditorRouter` mounted at `/api/v1/auditor`)
- **Modify:**
  - `backend/src/index.ts` (mount `/api/v1/orgs/:orgId/evidence`, `/api/v1/orgs/:orgId/assessments`, `/api/v1/auditor`)
- **Delete:**
  - `backend/src/assessment/` (entire directory)
  - `backend/src/auth/verifyAssessment.ts`
  - `backend/src/auth/requireApprovalRole.ts`
  - `backend/src/auth/auth.routes.ts`
- **Test:**
  - `backend/tests/m3/assessments-workflow.test.ts`

## Exact Endpoints & Hook Exports
1. Export `registerAssessmentFinalizedHook(fn: (assessmentId: string, orgId: string) => Promise<void>)` from `assessment.service.ts` (M4 wires POA&M auto-generation here cleanly).
2. Register `registerEvidenceVerifiedHook(...)` when module loads so verifying/rejecting an evidence artifact re-evaluates linked controls on non-finalized assessments.
3. Endpoints under `/api/v1/orgs/:orgId/assessments`:
   - `GET /` (`requireAuth`, `requireOrgRole()`): lists org assessments ordered by `created_at desc`.
   - `POST /` (`requireAuth`, `requireOrgRole(["org_admin", "security_lead"])`, body `{ title, framework_code = "nist_csf_2", period_start, period_end, target_maturity_default = 3.0, asset_ids?: string[] }`):
     - Validates `period_start <= period_end`, rejects overlapping non-finalized/existing assessment period for same `(orgId, framework_id)` (`409 PERIOD_OVERLAP`).
     - Creates `assessments` row (`status: "draft"`), inserts creator into `assessment_editors`, snapshots selected `active` org assets into `assessment_asset_snapshots` (defaults to all `active` `prod` assets if `asset_ids` omitted), seeds `control_assessments` for all controls mapped to that framework, writes `audit_logs` (`ASSESSMENT_CREATED`), returns `201 { success: true, assessment }`.
   - `GET /:id` (`requireAuth`, `requireOrgRole()`): returns `{ success: true, assessment, domains, controls, assetSnapshots }` where each control includes its CCF metadata (`code`, `title`, `plain_question`, `audience_tag`, `applicable_asset_types`, `scoping_tags`, `rubric_json`, `weight`, `domain_code`, `requirements`), its `control_assessments` state, `linkedEvidence` array, and matching `openScanFindings` from in-scope assets.
   - `PATCH /:id/scoping` (`requireAuth`, `requireOrgRole(["org_admin", "security_lead"])`, body `{ scoping_answers?: Record<string, boolean>, asset_ids?: string[] }`):
     - Blocks if `status === "finalized"` (`409 ASSESSMENT_LOCKED`) or `status === "revision_required"` (`409 CONTROL_LOCKED_IN_REVISION`) or `status === "submitted"` (`409 ASSESSMENT_NOT_EDITABLE`).
     - Updates `scoping_answers_json`, syncs `assessment_asset_snapshots` for selected `active` assets, auto-toggles `is_applicable` for controls whose `scoping_tags` are all explicitly `false` in `scoping_answers` (setting default `na_justification: "Excluded by scoping"`), records editor in `assessment_editors`, re-evaluates affected controls, returns `200 { success: true, assessment }`.
   - `PUT /:id/controls/:controlId` (`requireAuth`, `requireOrgRole(["org_admin", "security_lead", "contributor"])`, body `{ is_applicable?, na_justification?, target_maturity?, claimed_maturity?, inherent_likelihood?, contributor_note?, assigned_to? }`):
     - Blocks if `status === "finalized"` (`409 ASSESSMENT_LOCKED`) or `status === "submitted"` (`409 ASSESSMENT_NOT_EDITABLE`).
     - If `status === "revision_required"` and `controlAssessment.auditor_review_status !== "revision_required"` → `409 CONTROL_LOCKED_IN_REVISION` (**Review Focus #4**).
     - For `contributor`: must be either `controlAssessment.assigned_to === req.user.id` OR (`req.orgMembership.audienceTag !== null && req.orgMembership.audienceTag === control.audience_tag`) OR `assigned_to === null && req.orgMembership.audienceTag === null`; otherwise `403 CONTROL_NOT_ASSIGNED`. (Only `org_admin`/`security_lead` may change `assigned_to` or `target_maturity`.)
     - Records editor in `assessment_editors` (`control_edit`), runs `evaluateControlRules` + `calculateControlRisk`, persists `effective_maturity`, `flags_json`, `inherent_impact`, `inherent_likelihood`, `inherent_score`, `residual_score`, `last_edited_by`, returns `200 { success: true, controlAssessment }`.
   - `POST /:id/controls/:controlId/evidence` (`body { evidence_id }`) & `DELETE /:id/controls/:controlId/evidence/:evidenceId` (`requireAuth`, `requireOrgRole(["org_admin", "security_lead", "contributor"])`):
     - Same lock/revision/contributor checks, verifies `evidence_id` belongs to `orgId` (`404` otherwise), links/unlinks in `control_assessment_evidence`, records editor in `assessment_editors`, re-runs `evaluateControlRules` + `calculateControlRisk`, returns `200 { success: true, controlAssessment }`.
   - `POST /:id/submit` (`requireAuth`, `requireOrgRole(["org_admin", "security_lead"])`):
     - Allowed from `draft` or `revision_required` (`409` otherwise).
     - Validates every applicable control has `claimed_maturity !== null` and every `is_applicable === false` control has non-empty `na_justification` (`422 INCOMPLETE_ASSESSMENT`).
     - Refreshes/freezes `assessment_asset_snapshots` (full in `draft`, unlocked controls' scan refs in `revision_required`), recomputes all control rules/risks + `assessment_domain_results`, records submitter in `assessment_editors`, transitions `status = "submitted"`, writes `audit_logs` (`ASSESSMENT_SUBMITTED`), returns `200 { success: true, assessment }`.
   - `POST /:id/review` (`requireAuth`, `requireOrgRole(["auditor"])`, body `{ control_reviews: Array<{ control_id, auditor_review_status: "approved" | "revision_required", auditor_comment?, auditor_override_maturity?: number | null, auditor_override_reason?: string | null }>, request_revision?: boolean }`):
     - Requires `status === "submitted"` (`409`).
     - **SoD Check:** Queries `assessment_editors` for `(assessment_id, req.user.id)` — if row exists → `403 SEPARATION_OF_DUTIES_VIOLATION` (**Review Focus #2**).
     - Validates: `revision_required` control requires non-empty `auditor_comment` (`422`); `auditor_override_maturity != null` requires `auditor_override_reason.trim().length >= 15` (`422`).
     - Applies reviews, re-evaluates rules/risks via `evaluateControlRules` + `calculateControlRisk`, and if `request_revision === true` (requiring >=1 control in `revision_required`) transitions assessment to `status = "revision_required"`. Writes `audit_logs` (`ASSESSMENT_REVIEWED`). Returns `200 { success: true, assessment }`.
   - `POST /:id/finalize` (`requireAuth`, `requireOrgRole(["auditor"])`, body `{ auditor_summary: string (min 10 chars) }`):
     - Requires `status === "submitted"` (`409`).
     - **SoD Check:** Queries `assessment_editors` → `403 SEPARATION_OF_DUTIES_VIOLATION`.
     - Enforces all 4 finalization preconditions (`REVISION_CONTROLS_OPEN`, `UNRESOLVED_EVIDENCE_CONFLICTS`, `UNVERIFIED_EVIDENCE_PENDING` — **Review Focus #3**).
     - Freezes `evidence_snapshot_json` on every `control_assessments`, recomputes & upserts `assessment_domain_results` + `assessments` summary (`overall_maturity`, `overall_residual_risk`, `overall_risk_tier`, `auditor_summary`, `finalized_by`, `finalized_at`, `status: "finalized"`), writes `audit_logs` (`ASSESSMENT_FINALIZED`), calls registered `onAssessmentFinalized` hook, returns `200 { success: true, assessment, domains }`.
4. Auditor Queue Endpoint under `/api/v1/auditor`:
   - `GET /queue` (`requireAuth`): finds all orgs where `req.user` has `role = 'auditor'`, returns all `submitted` assessments across those orgs enriched with `organization_name`, `conflicts_count`, `unverified_count`, `stale_count`, ordered by `(conflicts_count + unverified_count) desc, submitted_at asc`.

## Tests (`backend/tests/m3/assessments-workflow.test.ts`)
Test through `createApp()` + Supertest with mocked in-memory Supabase store:
- **Review Focus #2 (Historical SoD):** User A edits Control 1, User B edits Control 1 (overwriting `last_edited_by`), then User A (even with `auditor` role) calls `POST /review` or `POST /finalize` → `403 SEPARATION_OF_DUTIES_VIOLATION`.
- **Review Focus #3 (Pending evidence blocks finalize):** Maturity 3 control backed only by `pending` evidence fails `POST /finalize` with `409 UNVERIFIED_EVIDENCE_PENDING`; once evidence becomes `verified`, `POST /finalize` returns `200` and populates `evidence_snapshot_json`.
- **Review Focus #4 (Partial unlock during `revision_required`):** Auditor requests revision on Control 1 while approving Control 2; contributor editing Control 2 or calling `PATCH /scoping` receives `409 CONTROL_LOCKED_IN_REVISION`; editing Control 1 succeeds (`200`).
- **Review Focus #5 (Post-finalization immutability):** After `finalized`, calling `PUT /controls/:controlId`, `PATCH /scoping`, or `POST /submit` returns `409 ASSESSMENT_LOCKED`.
- `EVIDENCE_CONFLICT` blocks `POST /finalize` (`409 UNRESOLVED_EVIDENCE_CONFLICTS`) until auditor either approves the capped score or supplies R5 override with >=15-char reason.

Run `cd backend; npx vitest run tests/m3/; npm run lint` and write report to `.superpowers/sdd/m3/task-3-report.md`.
