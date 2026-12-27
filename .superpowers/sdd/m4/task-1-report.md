# M4 Task 1 report - POA&M service, risk acceptance, scan re-verification

Status: DONE_WITH_CONCERNS (all work uncommitted)

## Files
- New: `backend/src/modules/poam/poam.schemas.ts`, `poam.service.ts`, `poam.routes.ts`
- New: `backend/supabase/migrations/007_poam_resolution_and_carry_forward.sql` (poam_items.resolution_note/resolved_by/resolved_at, control_assessments.carried_over_unconfirmed; ADD COLUMN IF NOT EXISTS)
- New test: `backend/tests/m4/poam.test.ts` (21 tests); extended `backend/tests/m1/migrations.test.ts` (migration 007, 5 tests)
- Modified: `backend/src/index.ts` (mounts `/api/v1/orgs/:orgId/poam`); `assessment.service.ts` (only exports `loadAssetScanContextsFromSnapshots` and the row interfaces `AssetSnapshotRow`, `ScanRow`, `ScanFindingRow`, needed by declaration emit)

## Behaviour
- Hook: `poam.service.ts` calls `registerPoamHooks()` at import (module-level flag, idempotent). `index.ts` imports `poam.routes`, which imports the service, so `createApp()` loads it; a test calls `createApp()` twice and sees exactly one `POAM_GENERATED` per finalize. The hook catches everything, so finalize never fails because of POA&M.
- `generatePoamOnFinalize(assessmentId, orgId, actor?)` writes `POAM_GENERATED` (after `{createdCount, skippedDuplicates}`) on every success, including zero created. On failure it writes `POAM_GENERATION_FAILED` and rethrows (hook swallows it). Audit entries use entity_type `assessment`, entity_id = assessment id.
- (superseded by Fix round 1) `isPoamGenerationMissing(orgId, assessmentId)`.
- `computeDueDate(priority, finalizedAt)` exported, pure, unit tested (15/30/90/180 days, UTC date).
- Open findings come from `loadAssetScanContextsFromSnapshots` (the audit's own view). Findings of one (asset, finding_type) merge into one item: highest severity wins (tie: lowest id), the others' titles are appended to the description. Only high/critical.
- Control items: applicable controls with effective_maturity < target_maturity; priority = lower-cased `classifyRiskTier(residual_score)` (medium if residual is null). Controls with null effective maturity are skipped.
- Dedupe: finding items by (asset_id, finding_type via scan_finding_id), control items by control_id via control_assessment_id. Same assessment: any status blocks. Other assessments: only active (open, in_progress, pending_reverify) blocks. So an accepted_risk/remediated item from an earlier period lets a new one be created.
- All selects that can grow use `selectAllPages`; id lookups are chunked at 50 ids per query.
- PATCH order of checks: 404, role 403, final item or bad transition 409, reason/note 422, owner not a member 422, then update filtered on the status that was read (no row -> 409 INVALID_STATUS_TRANSITION).
- Auditor sign-off works for any item in pending_reverify (also scan-backed ones), as the escape when re-scans stay inconclusive. Flag if it must be limited to control items.

## Route shapes
Common error body: `{ success:false, code, message, details? }`. Codes used: 401 UNAUTHORIZED, 403 ORG_ACCESS_DENIED / INSUFFICIENT_ROLE, 404 POAM_NOT_FOUND / ASSESSMENT_NOT_FOUND, 409 INVALID_STATUS_TRANSITION / ASSESSMENT_NOT_FINALIZED, 422 VALIDATION_ERROR / OWNER_NOT_IN_ORG / POAM_NOT_SCAN_BACKED. All members of the org can call GET.

Item shape (`PoamItemView`), used everywhere below:
```
{ id, organization_id, assessment_id, control_assessment_id|null, scan_finding_id|null, asset_id|null,
  title, description, priority: "critical"|"high"|"medium"|"low", owner_user_id|null, due_date|null (YYYY-MM-DD),
  status: "open"|"in_progress"|"pending_reverify"|"remediated"|"accepted_risk",
  acceptance_reason|null, accepted_by|null, reverified_scan_id|null,
  resolution_note|null, resolved_by|null, resolved_at|null, created_at, updated_at,
  scan_backed: boolean,
  control: { id, code, title } | null,        // control gap items
  asset:   { id, name } | null,
  finding: { id, finding_type, severity } | null }   // scan-backed items
```

### GET /api/v1/orgs/:orgId/poam
Query (all optional): `status`, `priority`, `owner_user_id` (uuid), `assessment_id` (uuid); invalid -> 422.
200: `{ success:true, items: PoamItemView[] }` sorted by priority (critical first), due date, created_at.

### PATCH /api/v1/orgs/:orgId/poam/:poamId
Body (strict, at least one of owner_user_id/due_date/status):
`{ owner_user_id?: uuid|null, due_date?: "YYYY-MM-DD"|null, status?: PoamStatus, acceptance_reason?: string, resolution_note?: string }`
`acceptance_reason` only with status `accepted_risk`; `resolution_note` only with status `remediated` (else 422).
Who may do what:
- org_admin, security_lead: any open/in_progress/pending_reverify change, owner, due date. `accepted_risk` is org_admin only (reason trimmed >= 15 chars, else 422). `remediated` is auditor only (403 for them).
- contributor: only items they own, only `status` among open/in_progress/pending_reverify; owner_user_id or due_date in the body -> 403.
- auditor: only `status: "remediated"` from pending_reverify with `resolution_note` (trimmed >= 15, else 422); anything else 403.
Transitions: open -> in_progress | pending_reverify | accepted_risk; in_progress -> open | pending_reverify | accepted_risk; pending_reverify -> in_progress | remediated | accepted_risk. remediated and accepted_risk are final (409).
200: `{ success:true, item: PoamItemView }`.
Audit: `POAM_STATUS_CHANGED` (before `{status}`, after `{status, acceptance_reason | resolution_note, resolved_by}`), `POAM_UPDATED` for owner/due changes.

### POST /api/v1/orgs/:orgId/poam/:poamId/reverify
No body. Roles: org_admin, security_lead, auditor, or the owning contributor (others 403). Needs a scan-backed item (else 422 POAM_NOT_SCAN_BACKED); final items -> 409. Runs `scanAsset` (so domain gating and history apply; retired asset -> 409 ASSET_RETIRED).
200: `{ success:true, verified: boolean, inconclusive: boolean, message: string, remainingFinding: { id, finding_type, severity, title } | null, scan: { id, scanned_at, scan_profile, score }, item: PoamItemView }`
- finding gone and scan conclusive: `verified:true`, item `remediated` with `reverified_scan_id`, `resolved_at` (no note).
- finding still present: `verified:false, inconclusive:false`, `remainingFinding` set; pending_reverify becomes in_progress, other statuses unchanged.
- scan could not check it: `verified:false, inconclusive:true`, status unchanged.

### POST /api/v1/orgs/:orgId/poam/generate
Body `{ assessment_id: uuid }`. Roles: org_admin, security_lead. 404 if the assessment is not in the org, 409 ASSESSMENT_NOT_FINALIZED if not finalized. Idempotent.
200: `{ success:true, createdCount, skippedDuplicates, alreadyGenerated: boolean }`. If a POAM_GENERATED entry already exists: `{ createdCount:0, skippedDuplicates:0, alreadyGenerated:true }` and nothing is written.


### GET /api/v1/orgs/:orgId/members (changed after Task 3a)
Each member is now `{ id, user_id, role, audience_tag, created_at, full_name: string|null, email: string|null }` for every role in the org. Values come from `auth.admin.getUserById` for ids in this org's member rows only (batches of 5); a failed lookup gives nulls. `pendingInvites` is unchanged (org_admin only). On PATCH /poam, moving to `accepted_risk` now also sets `resolved_at` (`resolved_by` stays null; `accepted_by` holds the person).

## Test evidence
- Red: with `src/modules/poam` absent, `npx vitest run tests/m4/poam.test.ts` fails to load: `Cannot find module './modules/poam/poam.routes' imported from .../src/index.ts`, no tests run. A first migration-test run also failed on my own regex escaping (fixed with `String.raw`), and an early green run exposed that the fake store returned live row references (audit "before" showed the new status); the test store now returns copies.
- Green: `npx vitest run` 12 files, 272/272 pass; `npm run lint` and `npm run build` exit 0.

## Concerns
- No database uniqueness backs the dedupe: two simultaneous generate runs for the same assessment could insert duplicates (finalize hook and a manual /generate at the same instant). Adding a unique index needs a migration decision, so I did not.
- The finalize hook runs inside the finalize request, so response time grows with the number of existing POA&M items in the org (all items are read to build the dedupe set).
- Frontend not touched (backend task only).

## Fix round 1
- I1: `hasPoamGenerationFailed` is replaced by `isPoamGenerationMissing(orgId, assessmentId)` in `poam.service.ts`: true only when the assessment is finalized in the org and has no POAM_GENERATED audit entry; false for non-finalized or unknown assessments. POAM_GENERATION_FAILED is still written for diagnosis but nothing depends on it. Task 2's `poamGenerationFailed` should call this helper.
- I2: `generatePoamOnFinalize` (and so `POST /poam/generate`) returns `{ createdCount:0, skippedDuplicates:0, alreadyGenerated:true }` without writing any audit entry when POAM_GENERATED already exists; otherwise `alreadyGenerated:false`. A retry after items were inserted but POAM_GENERATED could not be written creates no duplicates (same-assessment items count as covered) and then records POAM_GENERATED.
- I3: migration 007 adds partial unique indexes `uq_poam_items_assessment_control` on (assessment_id, control_assessment_id) and `uq_poam_items_assessment_finding` on (assessment_id, scan_finding_id), both CREATE UNIQUE INDEX IF NOT EXISTS with a WHERE ... IS NOT NULL. Migration test extended. This closes the earlier concurrency concern (a racing insert now fails and is audit-logged instead of duplicating).
- Tests added: all audit writes and inserts failing -> helper true, /generate repairs; helper false for draft/unknown; period-2 re-generate after period-1 items were remediated creates nothing and writes no entry; inserted-but-unrecorded retry. Red first: 6 failed (`isPoamGenerationMissing is not a function`, no `alreadyGenerated`, missing indexes).
- Green: `npx vitest run` 12 files, 277/277; `npm run lint` and `npm run build` exit 0.
