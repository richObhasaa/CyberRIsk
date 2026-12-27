# M3 Fix Round 2 - Backend report

## Changes
- evidence.service.ts: `deleteEvidence` now 409 EVIDENCE_LOCKED (before any mutation) when any linked control assessment's assessment is finalized, submitted, or revision_required with the control not itself revision_required. Added `registerEvidenceDeletedHook` (event: organizationId, actorUserId, controlAssessmentIds), fired after delete + audit log when links existed.
- assessment.service.ts: new shared `reevaluateControlAssessmentsById` (used by the verified hook and the new deleted hook; records editor `control_edit` only when an actor is passed). Deleted hook registered at the bottom. `submitAssessment`, `reviewAssessment`, `finalizeAssessment`, `updateScoping` final updates now `.eq("status", <read status>)` + `.maybeSingle()`, throwing 409 INVALID_STATUS_TRANSITION via `statusChangedError()` when no row returns; audit/hooks run after.
- tests/m3/assessments-workflow.test.ts: fake store gained an `onUpdate` hook; new describe "M3 fix round 2" with 7 tests.

## New tests: failing output before / after
Before (all 7 failed for the intended reason):
- delete while submitted -> `expected 200 to be 409`
- delete in revision_required approved/pending -> `expected 200 to be 409`
- delete in draft re-evaluates -> `expected [] to include 'UNVERIFIED_CLAIM'`
- finalize race, review race, submit race, scoping race -> each `expected 200 to be 409`
After: workflow file 14/14 pass; full suite 10 files, 165 tests pass.

## Final commands (from backend/)
- `npx vitest run` exit 0 (165 passed)
- `npm run lint` exit 0
- `npm run build` exit 0

## Concerns
- Fake store cannot model true concurrency; races are simulated by flipping status on the first control_assessments write.
- Delete hook runs after the row is deleted; a hook failure would 500 after deletion (same as the verified-hook pattern).
- No test added in evidence.test.ts; lock behaviour is covered through the full app in the workflow file, existing finalized test stays green.
