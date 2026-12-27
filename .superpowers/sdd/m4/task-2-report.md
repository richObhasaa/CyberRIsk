# M4 Task 2 report: gap report, dashboard, carry-forward, chatbot removal

Status: DONE (all work uncommitted).

## Test evidence
- Failing first: `npx vitest run tests/m4/reports-and-carryforward.test.ts` failed at load with
  `Failed to load url ../../src/modules/reports/executive-summary ... Does the file exist?` (no tests ran).
- Passing after: that file 18/18. Full suite `npx vitest run`: 13 files, 295/295 passed. `npm run lint` (tsc --noEmit) and `npm run build` exit 0.

## Files
Created
- backend/src/modules/reports/executive-summary.ts (pure `buildExecutiveSummary`)
- backend/src/modules/reports/report.service.ts, report.routes.ts, dashboard.service.ts
- backend/tests/m4/reports-and-carryforward.test.ts
Modified
- backend/src/modules/assessments/assessment.service.ts, assessment.schemas.ts, assessment.routes.ts
- backend/src/modules/poam/poam.service.ts (reads frozen findings)
- backend/src/index.ts (mounts reportRouter, dashboardRouter)
- backend/src/config/env.ts (DEEPSEEK_API_KEY removed), .env.example (DEEPSEEK lines removed)
- backend/package.json, package-lock.json (`npm uninstall openai`; nothing imported it)
Deleted
- backend/src/auth/chatbot.routes.ts (and the empty src/auth dir), backend/chatbot/** (the router was already unmounted in index.ts)

## Design notes
- Freezing (finalizeAssessment): after the preconditions and rollups, `snapshot_json` of every asset snapshot gets `open_findings` (the findings the audit used, from `loadAssetScanContextsFromSnapshots`), `latest_scan_score` and `latest_scan_at`. These writes overwrite, so a retried finalize is safe and a stale `open_findings` from an earlier failed finalize is replaced. `refreshSnapshotScanRefs` also strips the three frozen keys when a snapshot's scan reference changes (resubmit), and `syncAssetSnapshots` rebuilds the JSON from scratch.
- `executive_summary` is written in the same single UPDATE as `status: "finalized"` (atomic: a finalized row never lacks it), right after the findings are frozen. This is a deliberate deviation from "a separate write before the status update"; the guarantee is the same or stronger. The POA&M hook still runs after, so frozen data is already saved.
- `getFrozenOpenFindings(snapshots)` returns null when any snapshot has no `open_findings` array. POA&M `buildCandidates` uses it first and falls back to the live findings.
- Legacy fallback (audit finalized before this change): report derives findings live (`loadAssetScanContextsFromSnapshots`), scan score/time from live scans, and the summary from stored domain results; `frozen.findings` / `frozen.executiveSummary` are false. Never throws.
- Report data sources: assessment row, `assessment_domain_results`, control assessments (flags/overrides), snapshot JSON (names, CIA, findings, scan score). Only `poamItems` is live (`poamItemsLive: true`).
- createAssessment now returns `{ assessment, carryForwardSummary | null }` (the route unwraps it). Everything after the insert is in a try/catch; on failure the new draft (status draft, org filtered) is deleted (children cascade) and the original error is rethrown.
- Carry-forward: source must be in the org (404 ASSESSMENT_NOT_FOUND), finalized (409 ASSESSMENT_NOT_FINALIZED), same framework (422 FRAMEWORK_MISMATCH). Copies scoping_answers_json, active in-scope assets (retired ones counted in skippedRetiredAssets, unless `asset_ids` is sent explicitly), is_applicable, na_justification, target_maturity, claimed_maturity, contributor_note. Never copies auditor fields, evidence_snapshot_json, assigned_to, last_edited_by. Controls new since the source keep defaults. Evidence links are copied only if `expires_at >= new period_end` and not rejected (id lists chunked by 50). The cloned controls are then re-evaluated against the latest scans.
- `carried_over_unconfirmed` = true on cloned controls with a claimed_maturity or a manual N/A (is_applicable false and na_justification not "Excluded by scoping"). It clears in PUT only when claimed_maturity or is_applicable is sent with a different value, or `confirm_carried_over: true`.
- `CONTROL_ASSESSMENT_COLUMNS` now includes `carried_over_unconfirmed`; `normalizeControlAssessment` coerces it to a boolean (false when the column is absent).

## Route shapes (frontend contract)

All under `/api/v1/orgs/:orgId`, auth required, any org member unless noted. Errors: `{ success:false, code, message, details? }`.

### GET /assessments/:id/report
409 ASSESSMENT_NOT_FINALIZED before finalization; 404 ASSESSMENT_NOT_FOUND for another org's id.
```
{
  success: true,
  assessment: AssessmentRow,            // incl. executive_summary, auditor_summary, overall_*
  domains: [{ domain_id, domain_code, domain_name, sort_order,
              avg_claimed_maturity, avg_effective_maturity /* current */, avg_target_maturity /* target */,
              maturity_gap, avg_residual_risk, open_conflicts_count, unverified_count }],  // every framework domain, sort_order asc, nulls when nothing scored
  assetSnapshots: [{ id, source_asset_id, name, asset_type, url, environment, confidentiality, integrity,
                     availability, cia_impact_score, is_high_cia, latest_scan_id, latest_scan_score,
                     latest_scan_at, snapshotted_at, open_findings_count }],
  openFindings: [{ id, scan_id, asset_id, control_code, finding_type, severity, title, description,
                   remediation_hint, evidence_detail_json, status, asset_name }],
  conflictsAndOverrides: [{ control_id, control_code, control_title, domain_code, has_conflict, has_override,
                            flags, claimed_maturity, effective_maturity, auditor_override_maturity,
                            auditor_override_reason, auditor_review_status, auditor_comment }],
  executiveSummary: string,
  frozen: { findings: boolean, executiveSummary: boolean },   // false = legacy audit, derived live
  poamItems: PoamItemView[],            // items created by THIS audit; LIVE
  trackedInEarlierAudits: PoamItemView[], // ACTIVE items of other audits in the org covering this audit's gaps; LIVE
  poamItemsLive: true,                  // applies to both lists
  poamGenerationMissing: boolean
}
```

### GET /dashboard
```
{
  success: true,
  assets: { active },
  scans: { assetsWithScan, latestAverageScore /* number|null, 2 dp, active assets' latest scan */,
           recent: [{ id, asset_id, score, scan_profile, scanned_at, asset_name /* string|null */ }] },  // newest 5
  assessments: { active /* draft+submitted+revision_required */, finalized },
  pendingAuditorReviews,                // submitted count
  poam: { openByPriority: { critical, high, medium, low } /* open+in_progress+pending_reverify */,
          overdue /* active items with due_date < today (UTC) */ }
}
```

### POST /assessments (org_admin, security_lead)
Body adds optional `carry_from_assessment_id` (uuid). Response 201:
```
{ success: true, assessment: AssessmentRow,
  carryForwardSummary?: { clonedControls, skippedRetiredAssets, unconfirmedControls,
                          expiredEvidenceSkipped: RenewalEntry[], rejectedEvidenceSkipped: RenewalEntry[] } }   // only when carrying
  // RenewalEntry = { evidence_id, title, expires_at, controls: [{ id /* control id */, code, title }] }
  // one entry per artifact with all its controls, sorted by title (controls by code)
```
Without `carry_from_assessment_id` the body is unchanged (`{ success, assessment }`). New errors: 404 ASSESSMENT_NOT_FOUND, 409 ASSESSMENT_NOT_FINALIZED, 422 FRAMEWORK_MISMATCH (plus existing PERIOD_OVERLAP 409).

### GET /assessments/:id
Existing response plus `needsFreshEvidence: Array<RenewalEntry & { reason: "expired" | "rejected" }>`. Non-empty only for draft / revision_required assessments with `carried_from_assessment_id`; otherwise `[]`. A control is dropped from an entry once it is not applicable or has linked evidence that is not rejected and expires on/after `period_end`; entries with no controls left are dropped; sorted by title.

### PUT /assessments/:id/controls/:controlId
Body adds optional `confirm_carried_over: boolean`. Response `controlAssessment` now includes `carried_over_unconfirmed: boolean`.

### POST /assessments/:id/submit
422 INCOMPLETE_ASSESSMENT `details` now always has `missing_claimed_maturity`, `missing_na_justification` and `unconfirmed_carried_over` (control ids). Any flagged control blocks submit.

### POST /assessments/:id/finalize
Response unchanged. Side effects: findings/scan score frozen into asset snapshots, `assessments.executive_summary` set.

### Removed
`/api/chatbot/*`, `/api/url/audit`, `/api/assessment/create-organization` return the generic 404 (`NOT_FOUND`).

## Concerns / notes
- axios, mammoth, multer (multer is still used by evidence), pdf-parse, tesseract.js: only the chatbot used axios, mammoth, pdf-parse and tesseract.js; they are now unused but left installed (ruling only named openai). Candidate for a cleanup. `swagger.yaml` and `dist/` were not touched.
- The fake store used by the new test needs a cascade on assessment delete (implemented in the test); real cascade relies on the FKs in migration 005 (ON DELETE CASCADE on assessment_id).
- Dashboard latest-scan average does one `limit(1)` query per active asset (batched 20 at a time) because there is no per-asset latest-scan column; fine for typical asset counts.

## Fix round 1
- I1: new shared `classifySourceEvidence` (assessment.service.ts) classifies the source audit's links into carry / expired / rejected; used by createAssessment and by `getAssessmentDetail` (`needsFreshEvidence`). All queries org-scoped, id lists chunked. The ASSESSMENT_CREATED audit log stores counts only. The old `carryEvidenceLinks` was removed.
- I2: `listTrackedInEarlierAudits` in poam.service.ts reuses `buildCandidates` keys; `loadCoveredKeys` was refactored onto a shared `keyItems`, so the key logic exists once. Report adds `trackedInEarlierAudits` (active, other assessments, same org).
- Tests added: renewal list content, one artifact on two controls, disappearance after fresh evidence or N/A, empty for plain/finalized; tracked items for period 2 (not in poamItems), remediated absent, foreign org absent.
- Checks from backend/: `npx vitest run` 13 files, 298/298 pass; `npm run lint` and `npm run build` exit 0. New tests failed before the implementation (4 failing).
