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


## Rulings and details for this task
- Register through `registerAssessmentFinalizedHook`; do not import poam.service from assessment.service. Catch and audit-log generation errors as in R1, and add `POST /poam/generate` (idempotent; assessment must be finalized).
- Dedupe (R2): finding items by (asset_id, finding_type) through scan_finding_id; control items by control_id through control_assessment_id. Same assessment: skip if an item exists in any status. Earlier assessments: skip only if active.
- Priority: control gap = lower-cased risk tier of residual_score using the existing tier function; finding = its severity.
- PATCH permissions: org_admin and security_lead any item; contributor only items they own; auditor only pending_reverify -> remediated (R3); accepted_risk org_admin only, reason >= 15 characters. Check role (403) before reason (422). owner_user_id must be a member of the org (422). remediated and accepted_risk are final: 409 INVALID_STATUS_TRANSITION.
- Allowed moves: open -> in_progress | pending_reverify | accepted_risk; in_progress -> open | pending_reverify | accepted_risk; pending_reverify -> in_progress | remediated | accepted_risk.
- Reverify: scan-backed items only (else 422 POAM_NOT_SCAN_BACKED); roles org_admin, security_lead, auditor, or the owning contributor. Reuse `scanAsset`, never runPassiveScan directly, so domain gating and history are kept. Close only if the finding is absent AND Task 0's function says the scan is conclusive. Inconclusive: keep status, return { verified: false, inconclusive: true } and a plain message. Still present: pending_reverify becomes in_progress, other statuses unchanged, return remainingFinding.
- List responses include control code and title, asset name, finding type and severity, and owner id, so the UI needs no extra calls.
- Every status change writes audit_logs with before and after.

## User decisions - these override everything above
- Create migration backend/supabase/migrations/007_poam_resolution_and_carry_forward.sql (idempotent, ADD COLUMN IF NOT EXISTS): poam_items.resolution_note TEXT, poam_items.resolved_by UUID, poam_items.resolved_at TIMESTAMPTZ, control_assessments.carried_over_unconfirmed BOOLEAN NOT NULL DEFAULT false. The last one is used by Task 2. Do not edit 001-006. Extend the migration tests.
- Auditor sign-off (pending_reverify -> remediated) requires resolution_note of at least 15 characters after trimming, else 422. Store it with resolved_by and resolved_at, and in audit_logs. A clean re-scan closes without a note but sets resolved_at and reverified_scan_id.
- Generated items get due_date = finalized_at date + 15 / 30 / 90 / 180 days for critical / high / medium / low. One pure function, unit tested. Leads and admins may change it.
- Contributors may change ONLY status, on items they own, and only among open, in_progress and pending_reverify. Sending owner_user_id or due_date returns 403.
- Expose whether generation is missing: GET /poam/generation-status?assessment_id= is NOT wanted; instead Task 2's report returns poamGenerationFailed, so provide an exported helper hasPoamGenerationFailed(orgId, assessmentId) = a POAM_GENERATION_FAILED audit entry exists with no later POAM_GENERATED entry. Write POAM_GENERATED on every successful run, including zero items created.

## Rules for every M4 task
- Repo: C:\Users\geral\Documents\code\Projects\webdev\CyberRIsk, branch feat/rework-v2. Spec: docs/superpowers/specs/2026-12-23-assetra-core-features-detail.md (Feature 8, section 1.2). Where the rulings below differ from the plan text, the rulings win.
- Follow existing patterns: supabaseAdmin with organization_id filters on every query, AppError, validate(zod), requireAuth + requireOrgRole, writeAuditLog, status changes filtered on the status that was read (409 INVALID_STATUS_TRANSITION if no row).
- Backend work is test-first, through HTTP routes. Strict types, no any. Few comments, one line at most.
- NEVER run git commit, add, stash, checkout, restore, reset or push. No docker. Never mention any AI tool in code, docs or comments. Do not spawn subagents.
- Finish with the package's full checks (backend: npx vitest run, npm run lint, npm run build; frontend: npx tsc --noEmit, npx eslint on changed paths, npm run build). All exit 0.
- Write a report next to the brief (task-N-report.md) with failing-then-passing test output, and reply in under 15 lines: status, files, test summary, concerns.

