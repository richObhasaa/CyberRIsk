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


## Rulings and details for this task
- R4: freeze findings and executive summary during finalize, before the final status update, and build the report from the frozen data. POA&M items in the report are live and labelled so. A later re-scan must not change the report: test it.
- R5: copy na_justification; validate the source (404 / 409 ASSESSMENT_NOT_FINALIZED / 422 framework mismatch). Never copy auditor fields, evidence_snapshot_json or assigned_to. Set carried_from_assessment_id. Controls new since the source keep defaults.
- createAssessment must not leave a half-built draft: if any step after the insert fails, delete the new assessment (children cascade) and rethrow. Test that a retry then succeeds.
- Executive summary is a pure function with its own unit tests: up to 3 domains with the largest maturity gap, open high/critical findings, overrides, risk tier. It must read correctly with zero gaps, one gap and zero findings.
- Dashboard counts are org-scoped; test that a second org's data never appears.
- Chatbot removal: delete backend/src/auth/chatbot.routes.ts and backend/chatbot/, remove DEEPSEEK_API_KEY from env.ts and .env.example, and npm uninstall openai if nothing imports it. Do not read or edit any .env file.

## User decisions - these override everything above
- Carried-over answers must be confirmed. When cloning, set carried_over_unconfirmed = true (column from migration 007) on every control that received a claimed_maturity or a manual N/A. Not on controls auto-excluded by scoping, nor on controls without an answer.
- It becomes false when a PUT changes claimed_maturity or is_applicable to a different value, or sends confirm_carried_over: true (new optional boolean in the schema). Saving only a note, or re-sending the same values, must NOT clear it: the UI autosave always sends the full answer.
- submit returns 422 INCOMPLETE_ASSESSMENT with details.unconfirmed_carried_over (control ids) while any flag is true. Return the flag in controlAssessment.
- Report returns poamGenerationMissing from isPoamGenerationMissing(orgId, assessmentId) in modules/poam/poam.service.ts. Once findings are frozen at finalization, POA&M generation must read the frozen open_findings, so a later retry sees what the audit saw. Report before finalization is 409 ASSESSMENT_NOT_FINALIZED.
- Dashboard also returns the overdue POA&M count (active items with due_date before today).

## Current code notes from Tasks 0-1
- loadAssetScanContextsFromSnapshots returns the open findings the audit used (it includes findings a failed re-scan left open) plus checkedControlCodes. Freeze from its result, not from a raw query.
- PostgREST silently caps selects at 1000 rows: use selectAllPages (backend/src/db/paginate.ts) for anything that can grow, and avoid long id lists. Prefer count queries for dashboard numbers.
- Finalize awaits hooks after the status is final; the POA&M hook relies on the frozen data already being saved.

## Rules for every M4 task
- Repo: C:\Users\geral\Documents\code\Projects\webdev\CyberRIsk, branch feat/rework-v2. Spec: docs/superpowers/specs/2026-12-23-assetra-core-features-detail.md (Feature 8, section 1.2). Where the rulings below differ from the plan text, the rulings win.
- Follow existing patterns: supabaseAdmin with organization_id filters on every query, AppError, validate(zod), requireAuth + requireOrgRole, writeAuditLog, status changes filtered on the status that was read (409 INVALID_STATUS_TRANSITION if no row).
- Backend work is test-first, through HTTP routes. Strict types, no any. Few comments, one line at most.
- NEVER run git commit, add, stash, checkout, restore, reset or push. No docker. Never mention any AI tool in code, docs or comments. Do not spawn subagents.
- Finish with the package's full checks (backend: npx vitest run, npm run lint, npm run build; frontend: npx tsc --noEmit, npx eslint on changed paths, npm run build). All exit 0.
- Write a report next to the brief (task-N-report.md) with failing-then-passing test output, and reply in under 15 lines: status, files, test summary, concerns.

