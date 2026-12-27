# M3 Tasks 4 & 5 Report — Frontend Evidence Vault, Unified 6-Function Assessment Workspace, & Auditor Review Queue

## Status
**DONE_WITH_CONCERNS** (minor integration note: `backend/src/modules/assessments/` was not yet on disk when this task ran, so `assessmentApi` and `auditorApi` types were built strictly from `tasks-4-5-brief.md` and `task-3-brief.md` — recommend a quick end-to-end payload check once Task 3 merges).

## Files Changed

### Deleted
- `frontend/app/assessment/` (entire legacy directory removed cleanly)

### Modified
- `frontend/app/lib/apiClient.ts`
  - Added TypeScript interfaces matching M3 Tasks 2 & 3 backend response shapes (`EvidenceArtifact`, `EvidenceDownloadResponse`, `VerifyEvidencePayload`, `Framework`, `FrameworkDomain`, `FrameworkRequirement`, `AssessmentSummary`, `AssessmentDomainResult`, `AssessmentAssetSnapshot`, `LinkedControlEvidence`, `ControlAssessmentRecord`, `AssessmentControlItem`, `CreateAssessmentPayload`, `ScopingPayload`, `SaveControlPayload`, `ControlReviewInput`, `AuditorQueueItem`).
  - Added `evidenceApi`, `frameworkApi`, `assessmentApi`, and `auditorApi` using `apiFetch` (`credentials: "include"`). Zero `localStorage` usage.
- `frontend/app/components/Navbar.tsx`
  - Added **Assessments** (`/assessments`), **Evidence** (`/evidence`), and **Auditor Queue** (`/auditor`, shown when active role is `auditor` or user holds `auditor` role in any org).
- `frontend/app/dashboard/page.tsx`
  - Activated **Risk Assessments** (`/assessments`), **Evidence Vault** (`/evidence`), and **Auditor Queue** (`/auditor`, auditor role) in Quick Actions. Kept `POA&M Tracker` under Upcoming M4.

### Created
- `frontend/app/evidence/page.tsx` — Evidence Vault (`ProtectedRoute`)
  - Drag-and-drop/browse uploader (`.pdf,.png,.jpg,.jpeg,.docx,.txt,.json,.csv`, ≤10 MB), Title, Doc Type, Evidence Date, optional Expiry Date (defaults +1 yr), explicit `INVALID_FILE_SIGNATURE` / `FILE_TOO_LARGE` error feedback.
  - Status filters (`All`, `Pending`, `Verified`, `Rejected`, `Expired`).
  - Vault table with doc type, SHA-256 prefix, evidence/expiry dates (`Expired` badge), `auditor_status` badge, linked control count, **Download** (opens 5-min signed URL in new tab), **Verify / Reject** (auditor only; rejection requires ≥5-char note), and **Delete** (`org_admin`/`security_lead`; handles `409 EVIDENCE_LOCKED`).
- `frontend/app/assessments/page.tsx` — Assessments List (`ProtectedRoute`)
  - Assessment cards showing status badge, period dates, overall maturity & residual risk / risk tier, Workspace link (`/assessments/[id]`), and Report link (`/assessments/[id]/report` when finalized).
  - **"+ New Assessment"** modal (`org_admin`/`security_lead`): Title, Framework selector (defaults `nist_csf_2`), Period Start/End, Target Maturity Default (1–5, default 3.0), active asset multi-select (pre-selects `prod` assets).
- `frontend/app/assessments/[id]/components/ScopingPanel.tsx`
  - Collapsible panel with 5 scoping toggles (`public_web`, `cloud_or_infra`, `third_party_vendors`, `physical_datacenter`, `remote_workforce`), in-scope active asset picker, and **"Scan All Web Assets"** batch scan button calling `assetApi.runScan` sequentially.
  - Editable by `org_admin`/`security_lead` only in `draft`; read-only in `submitted`/`revision_required`/`finalized`.
- `frontend/app/assessments/[id]/components/EvidencePickerDrawer.tsx`
  - Slide-over drawer with **Org Vault** search/link/unlink tab and **Upload & Link New** tab (uploads via `evidenceApi.upload` and immediately links via `assessmentApi.linkEvidence`).
- `frontend/app/assessments/[id]/components/ControlCard.tsx`
  - Control code, title, plain-English question, mapped NIST CSF 2.0 requirement tags, audience badge, and deterministic flag badges (`EVIDENCE_CONFLICT`, `UNVERIFIED_CLAIM`, `STALE_EVIDENCE`).
  - 5 plain-English maturity cards from `rubric_json["1".."5"]` + `N/A` toggle with required justification textarea.
  - 500ms debounced auto-save calling `assessmentApi.saveControl` with live `"Saving..."` / `"Saved"` indicator and live `effective_maturity` + `residual_score` display.
  - Inline scan telemetry panel with red conflict warning when `EVIDENCE_CONFLICT` fires.
  - Inline evidence chips (download signed URL, unlink when editable) + Attach Evidence button opening `EvidencePickerDrawer`.
  - Respects `revision_required` partial locking (`Approved — Locked` badge on approved controls; auditor comment banner on flagged controls).
- `frontend/app/assessments/[id]/page.tsx` — Unified 6-Function Assessment Workspace (`ProtectedRoute`)
  - Left sidebar with all 6 NIST CSF 2.0 functions (`GV`, `ID`, `PR`, `DE`, `RS`, `RC`), live answered/total counts, conflict/unverified badges, and filter pills (`All` | `My Assigned` | `Technical` | `Governance` | `Business`).
  - Header **Submit for Auditor Review** button (`org_admin`/`security_lead`, disabled until all applicable controls are answered and N/A controls are justified).
- `frontend/app/auditor/page.tsx` — Auditor Review Queue (`ProtectedRoute`)
  - Fetches `auditorApi.queue()` across orgs where user holds `auditor` role, displaying conflicts/unverified/stale counts and linking to `/auditor/[assessmentId]?orgId=<orgId>`.
- `frontend/app/auditor/[assessmentId]/page.tsx` — Auditor Review & Finalization (`ProtectedRoute`)
  - Flag filter pills (`All` | `Conflicts` | `Unverified` | `Stale` | `Pending`).
  - Shows Claimed vs. Effective maturity, linked open scan findings, inline Evidence Download + Verify/Reject (with mandatory rejection reason modal).
  - Per-control Approve / Request Revision toggle, mandatory comment for revisions, optional R5 override maturity (1–5) + ≥15-char reason validation.
  - **Save Reviews** / **Request Revision** buttons calling `assessmentApi.review`.
  - **Approve & Finalize** slide-over drawer requiring `auditor_summary` (≥10 chars) and irreversible confirmation checkbox, calling `assessmentApi.finalize`.

## Verification Results
- `Test-Path frontend\app\assessment` → `False`
- `localStorage` matches across `frontend/app/` → `0`
- Legacy `/assessment` route matches across `frontend/app/` → `0`
- `cd frontend; npm run build` → **exit code 0**, `✓ Compiled successfully in 6.6s`, 0 TypeScript errors. All routes generated:
  - `/assessments` (static)
  - `/assessments/[id]` (dynamic)
  - `/evidence` (static)
  - `/auditor` (static)
  - `/auditor/[assessmentId]` (dynamic)

## Concerns / Integration Notes
1. `backend/src/modules/assessments/` had not been created yet at verification time; frontend types match `tasks-4-5-brief.md` and `task-3-brief.md` verbatim (`evidence`, `assessments`, `assessment`, `domains`, `controls`, `assetSnapshots`, `controlAssessment`, `queue`). Double-check `controls[].controlAssessment` nesting when Task 3 completes.
2. `/assessments/[id]/report` link is wired for finalized assessments as requested (report page itself is outside M3 Tasks 4 & 5 scope).
3. No `git commit`, `git push`, or `docker` commands were run.
