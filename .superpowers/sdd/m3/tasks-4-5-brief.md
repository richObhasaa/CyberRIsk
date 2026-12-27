# M3 Tasks 4 & 5 Brief — Frontend Evidence Vault (`/evidence`), Unified 6-Function Assessment Workspace (`/assessments`), & Auditor Review Queue (`/auditor`)

## Global Constraints
- **Brand:** **Assetra** everywhere.
- **Cookie Auth Only:** All API requests through `apiFetch` in `frontend/app/lib/apiClient.ts` (`credentials: "include"`). **ZERO `localStorage` usage.**
- **Strict Response Field Parity with M3 Tasks 2 & 3 Backend:**
  - `GET /api/v1/orgs/:orgId/evidence` -> `{ success, evidence: EvidenceArtifact[] }`
  - `POST /api/v1/orgs/:orgId/evidence` (`FormData`: `file`, `title`, `doc_type`, `evidence_date`, optional `expires_at`) -> `201 { success, evidence: EvidenceArtifact }`
  - `GET /api/v1/orgs/:orgId/evidence/:evidenceId/download` -> `{ success, downloadUrl, expiresInSeconds, filename }`
  - `PATCH /api/v1/orgs/:orgId/evidence/:evidenceId/verify` `{ auditor_status: "verified" | "rejected", auditor_note? }` -> `{ success, evidence }`
  - `DELETE /api/v1/orgs/:orgId/evidence/:evidenceId` -> `{ success: true }`
  - `GET /api/v1/frameworks` -> `{ success, frameworks }`
  - `GET /api/v1/orgs/:orgId/assessments` -> `{ success, assessments: AssessmentSummary[] }`
  - `POST /api/v1/orgs/:orgId/assessments` `{ title, framework_code?, period_start, period_end, target_maturity_default?, asset_ids? }` -> `201 { success, assessment }`
  - `GET /api/v1/orgs/:orgId/assessments/:id` -> `{ success, assessment, domains, controls, assetSnapshots }`
  - `PATCH /api/v1/orgs/:orgId/assessments/:id/scoping` `{ scoping_answers?, asset_ids? }` -> `{ success, assessment }`
  - `PUT /api/v1/orgs/:orgId/assessments/:id/controls/:controlId` `{ is_applicable?, na_justification?, target_maturity?, claimed_maturity?, inherent_likelihood?, contributor_note?, assigned_to? }` -> `{ success, controlAssessment }`
  - `POST /api/v1/orgs/:orgId/assessments/:id/controls/:controlId/evidence` `{ evidence_id }` -> `{ success, controlAssessment }`
  - `DELETE /api/v1/orgs/:orgId/assessments/:id/controls/:controlId/evidence/:evidenceId` -> `{ success, controlAssessment }`
  - `POST /api/v1/orgs/:orgId/assessments/:id/submit` -> `{ success, assessment }`
  - `POST /api/v1/orgs/:orgId/assessments/:id/review` `{ control_reviews, request_revision? }` -> `{ success, assessment }`
  - `POST /api/v1/orgs/:orgId/assessments/:id/finalize` `{ auditor_summary }` -> `{ success, assessment, domains }`
  - `GET /api/v1/auditor/queue` -> `{ success, queue: AuditorQueueItem[] }`
- **Delete Legacy:** Delete `frontend/app/assessment/` (entire directory — superseded by `/assessments`).
- **No Auto-Commit / No Auto-Docker / No Subagents.**

## Files
- **Modify:**
  - `frontend/app/lib/apiClient.ts` (add `evidenceApi`, `frameworkApi`, `assessmentApi`, `auditorApi` + exact TypeScript interfaces matching M3 backend!)
  - `frontend/app/components/Navbar.tsx` (add **Assessments** `/assessments`, **Evidence** `/evidence`, and **Auditor Queue** `/auditor` for `auditor` role; remove old `/assessment` link)
  - `frontend/app/dashboard/page.tsx` (activate Assessments, Evidence Vault, and Auditor Queue links)
- **Delete:**
  - `frontend/app/assessment/` (entire legacy directory)
- **Create:**
  - `frontend/app/evidence/page.tsx`
  - `frontend/app/assessments/page.tsx`
  - `frontend/app/assessments/[id]/page.tsx`
  - `frontend/app/assessments/[id]/components/ScopingPanel.tsx`
  - `frontend/app/assessments/[id]/components/ControlCard.tsx`
  - `frontend/app/assessments/[id]/components/EvidencePickerDrawer.tsx`
  - `frontend/app/auditor/page.tsx`
  - `frontend/app/auditor/[assessmentId]/page.tsx`

## UI Requirements
1. **Evidence Vault (`/evidence`, `ProtectedRoute`):**
   - Upload form (`org_admin`/`security_lead`/`contributor`): drag-and-drop or file picker (`.pdf,.png,.jpg,.jpeg,.docx,.txt,.json,.csv`, ≤10 MB), Title, Doc Type (`policy` | `screenshot` | `log` | `report` | `config_export`), Evidence Date, optional Expiry Date (defaults +1 yr), clear server error feedback (`INVALID_FILE_SIGNATURE`, `FILE_TOO_LARGE`).
   - Vault table showing title, doc type, SHA-256 prefix, `evidence_date` / `expires_at` (`Expired` badge if `is_expired`), `auditor_status` badge (`pending` / `verified` / `rejected`), linked control count, **Download** (opens 5-min signed URL in new tab), **Verify / Reject** (`auditor` only — rejection requires note), and **Delete** (`org_admin`/`security_lead`, displays `EVIDENCE_LOCKED` if referenced by a finalized audit).
2. **Assessments List (`/assessments`, `ProtectedRoute`):**
   - Lists org assessments with status badge (`draft` / `submitted` / `revision_required` / `finalized`), period dates, overall maturity & risk tier, and links to Workspace (`/assessments/[id]`) or Report (`/assessments/[id]/report` when finalized).
   - **"+ New Assessment"** modal (`org_admin`/`security_lead`): Title, Period Start/End, Target Maturity Default (1–5, default 3.0), active asset multi-select.
3. **Unified 6-Function Workspace (`/assessments/[id]`, `ProtectedRoute`):**
   - Collapsible `ScopingPanel` (`org_admin`/`security_lead`, read-only when `submitted`/`revision_required`/`finalized`): in-scope active asset picker + **"Scan All Web Assets"** button + 5 scoping toggles (`public_web`, `cloud_or_infra`, `third_party_vendors`, `physical_datacenter`, `remote_workforce`).
   - Left Sidebar: all 6 NIST CSF 2.0 domains (`GV`, `ID`, `PR`, `DE`, `RS`, `RC`) with live answered/total counts, conflict/unverified badges, and role filter pills (`All` | `My Assigned` | `Technical` | `Governance` | `Business`).
   - Main Panel (`ControlCard`):
     - Control title, plain-English question, mapped NIST CSF 2.0 requirement tags, audience badge, and deterministic flag badges (`UNVERIFIED_CLAIM`, `EVIDENCE_CONFLICT`, `STALE_EVIDENCE`).
     - **5 Plain-English Maturity Cards** rendered from `control.rubric_json["1".."5"]` + **`N/A`** toggle (with required justification textarea when `N/A`).
     - **Debounced Auto-Save (500ms)** calling `assessmentApi.saveControl(...)` with live `"Saving..."` / `"Saved"` indicator and live `effective_maturity` + `residual_score` display.
     - **Inline Telemetry Panel:** shows matching open `asset_scan_findings` from in-scope assets with red conflict warning when `EVIDENCE_CONFLICT` fires.
     - **Inline Evidence Chips + `EvidencePickerDrawer`:** pick existing Org Evidence Vault items or upload a brand-new file right inside the drawer and link it immediately.
     - Respects `revision_required` partial locking (locked controls show `Approved — Locked` badge; flagged controls show the auditor's comment banner).
   - Header **Submit for Auditor Review** button (`org_admin`/`security_lead`, disabled until all applicable controls answered).
4. **Independent Auditor Review Queue (`/auditor` & `/auditor/[assessmentId]`, `ProtectedRoute`):**
   - `/auditor`: lists `auditorApi.queue()` across orgs where user is `auditor`, sorted by conflicts/unverified count, linking to `/auditor/[assessmentId]?orgId=<orgId>`.
   - `/auditor/[assessmentId]`: flag filter pills (`All` | `Conflicts` | `Unverified` | `Stale` | `Pending`), shows Claimed vs. Effective maturity, linked scan findings, inline Evidence Download + Verify/Reject buttons, per-control Approve / Request Revision + mandatory comment, optional R5 Override Maturity + ≥15-char reason, **"Save Reviews / Request Revision"** button, and **"Approve & Finalize"** drawer requiring `auditor_summary` (≥10 chars) + irreversible confirmation.

## Verification
1. Verify zero references to `localStorage` or old `/assessment` route remain in `frontend/app/`.
2. Run `cd frontend; npm run build` — Expected: `✓ Compiled successfully`, 0 TypeScript errors.
3. Write report to `.superpowers/sdd/m3/tasks-4-5-report.md`.
