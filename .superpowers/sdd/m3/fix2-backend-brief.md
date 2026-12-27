# M3 Fix Round 2 - Backend

Repo: C:\Users\geral\Documents\code\Projects\webdev\CyberRIsk (package: backend/). Express 4 + TypeScript + Supabase + Vitest.
Files you may change: backend/src/modules/assessments/assessment.service.ts, backend/src/modules/evidence/evidence.service.ts, backend/tests/m3/assessments-workflow.test.ts, backend/tests/m3/evidence.test.ts. Another agent is editing frontend/ at the same time: do not touch it.

## B1. Deleting evidence bypasses the audit lock and leaves stale scores
`deleteEvidence` only refuses when a linked assessment is `finalized`. But `unlinkEvidenceFromControl` returns 409 while an assessment is `submitted`, and in `revision_required` for any control not itself marked `revision_required`. Delete removes the links, so it is a way around that lock. It also never re-runs the rules, so a control keeps an uncapped `effective_maturity` after its only evidence is gone, and the actor is not recorded for Separation of Duties.

Required behaviour:
1. Return `409 EVIDENCE_LOCKED` when ANY linked control assessment belongs to an assessment that is `finalized`, or `submitted`, or `revision_required` while that control's `auditor_review_status` is not `revision_required`. Check before any mutation. Use a message that fits (keep the existing finalized message for the finalized case).
2. When deletion is allowed and links existed: after the evidence row is deleted, re-evaluate exactly the affected control assessments, and record the actor in `assessment_editors` for each affected assessment with first_action `control_edit` (same upsert as `recordEditor`).
3. evidence.service must not import assessment.service (circular). Follow the existing `registerEvidenceVerifiedHook` pattern: add an evidence-deleted hook carrying the organization id, actor id and affected control assessment ids, registered at the bottom of assessment.service.ts. Factor the re-evaluation already inside the verified hook into one shared function rather than duplicating it.

Tests (real behaviour through the HTTP routes): delete while `submitted` -> 409 and evidence plus link still exist; delete while `revision_required` on an `approved`/`pending` control -> 409; on a `revision_required` control -> succeeds; delete in `draft` of the only evidence behind a Maturity 3+ claim -> control gains `UNVERIFIED_CLAIM` and `effective_maturity` 2.5, and the actor appears in `assessment_editors`. Existing finalized test stays green.

## B2. Status transitions are not atomic
`submitAssessment`, `reviewAssessment` and `finalizeAssessment` read the status, do work, then update `assessments` by id only. A review racing a finalize can move a finalized assessment back to `revision_required`, and two finalizes both fire the finalized hooks (which will create duplicate POA&M items in M4).

Required behaviour: each of those three final `assessments` updates must also filter on `.eq("status", <the status that was read>)` and use `.maybeSingle()`. If no row comes back without an error, throw `AppError(409, "INVALID_STATUS_TRANSITION", "Assessment status changed while this request was in progress; reload and try again")`. Audit log and hooks must run only after a successful update. Do not reorder the existing control writes.
`updateScoping`'s final update gets the same filter.

Test: simulate the status changing between read and write (e.g. make the fake Supabase store flip the row's status when a chosen earlier write happens) and assert 409, status unchanged by the loser, and that a hook registered with `registerAssessmentFinalizedHook` was not called.

## Rules
- Write each test first and see it fail for the right reason, then implement.
- Strict types, no `any`, match existing style. Few comments, one line at most, only for a non-obvious reason. No unrelated refactors.
- NEVER run git commit, add, stash, checkout, restore, reset or push. No docker. Never mention any AI tool in code or comments.
- Do not spawn subagents.
- Finish with, from backend/: `npx vitest run`, `npm run lint`, `npm run build`. All must exit 0.
