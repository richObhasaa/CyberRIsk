# M3 Task 3 Report — Unified Assessments API, State Machine, Snapshots & Auditor Review Queue

## Status
DONE

## Files Created
- [assessment.schemas.ts](file:///C:/Users/geral/Documents/code/Projects/webdev/CyberRIsk/backend/src/modules/assessments/assessment.schemas.ts) — Zod request/param schemas for create, scoping, control edits, evidence linking, auditor review, and finalization.
- [assessment.service.ts](file:///C:/Users/geral/Documents/code/Projects/webdev/CyberRIsk/backend/src/modules/assessments/assessment.service.ts) — Complete assessment lifecycle service, historical SoD ledger (`assessment_editors`), asset snapshot sync/refresh, rule/risk evaluation integration, domain rollups, finalization preconditions & evidence snapshot freezing, `registerAssessmentFinalizedHook`, `registerEvidenceVerifiedHook` auto-registration, and cross-org auditor queue.
- [assessment.routes.ts](file:///C:/Users/geral/Documents/code/Projects/webdev/CyberRIsk/backend/src/modules/assessments/assessment.routes.ts) — Exports `assessmentRouter` (`/api/v1/orgs/:orgId/assessments`) and `auditorRouter` (`/api/v1/auditor`).
- [assessments-workflow.test.ts](file:///C:/Users/geral/Documents/code/Projects/webdev/CyberRIsk/backend/tests/m3/assessments-workflow.test.ts) — 7 end-to-end Supertest workflow tests covering all review focuses and state machine invariants.

## Files Modified
- [index.ts](file:///C:/Users/geral/Documents/code/Projects/webdev/CyberRIsk/backend/src/index.ts) — Mounted `/api/v1/orgs/:orgId/evidence`, `/api/v1/orgs/:orgId/assessments`, and `/api/v1/auditor`.

## Legacy Files Deleted
- `backend/src/assessment/assessment.routes.ts`
- `backend/src/assessment/assessment.service.ts`
- `backend/src/assessment/scoring.engine.ts`
- `backend/src/auth/verifyAssessment.ts`
- `backend/src/auth/requireApprovalRole.ts`
- `backend/src/auth/auth.routes.ts`

(Left `backend/src/auth/chatbot.routes.ts` untouched as instructed.)

## Key Invariants Implemented
- **Historical Separation of Duties (SoD):** Every create, scoping, asset-scope, control edit, evidence link/unlink, and submit upserts `(assessment_id, user_id, first_action)` into `assessment_editors` (`ignoreDuplicates: true` / `ON CONFLICT DO NOTHING`). Both `POST /review` and `POST /finalize` check `assessment_editors` and reject with `403 SEPARATION_OF_DUTIES_VIOLATION` even when `last_edited_by` was overwritten.
- **State Machine & Partial Unlock:**
  - `draft -> submitted`: validates completeness (`claimed_maturity` for applicable, non-empty `na_justification` for N/A), refreshes/freezes asset snapshots, recomputes rules/risks (`isDraft: false`) and domain rollups, logs `ASSESSMENT_SUBMITTED`.
  - `submitted -> revision_required`: auditor-only with SoD check; validates non-empty `auditor_comment` for `revision_required` controls and `>=1` control marked `revision_required` before mutating DB. Editing locked controls or calling `PATCH /scoping` returns `409 CONTROL_LOCKED_IN_REVISION`.
  - `revision_required -> submitted`: refreshes scan refs for asset types matching unlocked controls and re-evaluates unlocked controls without mutating locked controls.
  - `submitted -> finalized`: enforces `REVISION_CONTROLS_OPEN`, `UNRESOLVED_EVIDENCE_CONFLICTS` (live re-evaluated flags, cleared by re-scan, approval, or valid R5 override with >=15-char reason), and `UNVERIFIED_EVIDENCE_PENDING` (all linked evidence backing applicable controls with `claimed_maturity >= 3` must be `verified`). Freezes `evidence_snapshot_json`, upserts `assessment_domain_results`, writes summary fields and `audit_logs`, and invokes registered `onAssessmentFinalized` hooks.
  - **Post-finalization lock:** Writes to controls, scoping, evidence links, submit, review, or finalize return `409 ASSESSMENT_LOCKED`.
- **Hooks:**
  - Exported `registerAssessmentFinalizedHook(fn: (assessmentId: string, orgId: string) => Promise<void>)` from `assessment.service.ts` (returns unsubscribe callback).
  - Registered `registerEvidenceVerifiedHook(...)` on module load to re-evaluate linked controls (and domain rollups for non-draft assessments) on non-finalized assessments when evidence is verified/rejected.
- **Deterministic Likelihood Evaluation:** `evaluateSingleControl` passes `baseLikelihood` only when explicitly provided in `PUT /:id/controls/:controlId`, defaulting to `3.0` on re-evaluations to prevent double-adding finding severity deltas.

## Verification
Command run:
`cd backend; npx vitest run; npm run lint`

Results:
- **Vitest:** `Test Files  10 passed (10)`, `Tests  158 passed (158)` (exit code `0`)
  - Including `tests/m3/assessments-workflow.test.ts` (7 tests, 667ms)
- **TypeScript (`tsc --noEmit`):** 0 errors (exit code `0`)

## Notes / Minor Observations
- `assessment.service.ts` is clean and strictly typed with zero `any`, matching existing repository conventions (`toNumber` coercion for Postgres `NUMERIC` columns, `writeAuditLog`, `AppError`).
- `backend/src/auth/auth.routes.ts`, `verifyAssessment.ts`, `requireApprovalRole.ts`, and `backend/src/assessment/` had no remaining imports across `backend/src/` or `backend/tests/`.
- No git commits, pushes, or docker commands were executed.

## Fix Round 1
Applied 4 surgical response-shape fixes in `backend/src/modules/assessments/assessment.service.ts` to match frontend `apiClient.ts` contracts, plus regression assertions in `backend/tests/m3/assessments-workflow.test.ts`:
1. **`getAssessmentDetail` → `controls[]`:** `id` is now `control.id` (catalog ID), includes `default_target_maturity` and `domain_id`, nests state under `controlAssessment: ca`, and adds `is_expired: ev.expires_at < todayIso` on each `linkedEvidence` item.
2. **`getAssessmentDetail` → `assetSnapshots[]`:** Flattened `asset_id`, `name`, `asset_type`, `url`, `environment`, `confidentiality`, `integrity`, `availability`, `cia_impact_score`, `latest_scan_id`, `latest_scan_score`, `latest_scan_at`, and `snapshotted_at` alongside `snapshot_json` (added `score` to `ScanRow` and `asset_scans` selects, returned `scanById` from `loadAssetScanContextsFromSnapshots`).
3. **`domains[]` canonical snake_case:** Added `CanonicalDomainResult` (`domain_id`, `domain_code`, `domain_name`, `sort_order`, `avg_claimed_maturity`, `avg_effective_maturity`, `avg_target_maturity`, `maturity_gap`, `avg_residual_risk`, `open_conflicts_count`, `unverified_count`) returned identically by both `getAssessmentDetail` and `finalizeAssessment`.
4. **Regression assertions:** Updated `assessments-workflow.test.ts` to assert `controls[].id`, `controlAssessment`, `linkedEvidence[0].is_expired`, `assetSnapshots[0].asset_id`/`name`/`latest_scan_score`/`latest_scan_at`, and snake_case `domains[0].domain_code`/`domain_id`/`domain_name` on both `GET /:id` and `POST /:id/finalize`.

Verification (`cd backend; npx vitest run; npm run lint`):
- **Vitest:** 10 passed (10), 158 passed (158) (exit code `0`)
- **TypeScript (`tsc --noEmit`):** 0 errors (exit code `0`)
