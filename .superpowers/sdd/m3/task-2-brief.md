# M3 Task 2 Brief — Reusable Org Evidence Vault (`modules/evidence`)

## Global Constraints
- **Upload Security:** 10 MB size cap; verify **magic bytes** (never trust filename extension or MIME header alone); compute SHA-256 hash; store in private Supabase Storage bucket `evidence-vault` under deterministic UUID path `org/${orgId}/evidence/${evidenceId}.${ext}`; serve downloads ONLY via 5-minute signed URLs.
- **RBAC:** Upload (`org_admin`, `security_lead`, `contributor`); Verify/Reject (`auditor` ONLY); Delete (`org_admin`, `security_lead`, blocked with `409 EVIDENCE_LOCKED` if referenced by any `finalized` assessment).
- **Do NOT edit `backend/src/index.ts` or `backend/src/engine/**`** (Task 3 wires `evidenceRouter` into `index.ts`; Task 1 owns `engine/`).
- **No Auto-Commit / No Auto-Docker / No Subagents.**

## Files to Create
- `backend/src/modules/evidence/magicBytes.ts`
- `backend/src/modules/evidence/evidence.schemas.ts`
- `backend/src/modules/evidence/evidence.service.ts`
- `backend/src/modules/evidence/evidence.routes.ts`
- `backend/tests/m3/evidence.test.ts`

## Exact Interfaces to Produce

1. `backend/src/modules/evidence/magicBytes.ts`:
   ```ts
   export interface VerifiedFileType {
     ext: "pdf" | "png" | "jpg" | "docx" | "txt";
     mime: string;
   }
   export function detectVerifiedFileType(buf: Buffer): VerifiedFileType | null
   ```
   - Checks magic bytes strictly:
     - PDF: starts with `%PDF-` (`25 50 44 46 2D`) → `{ ext: "pdf", mime: "application/pdf" }`
     - PNG: `89 50 4E 47 0D 0A 1A 0A` → `{ ext: "png", mime: "image/png" }`
     - JPEG: `FF D8 FF` → `{ ext: "jpg", mime: "image/jpeg" }`
     - DOCX (ZIP container): `50 4B 03 04` AND buffer contains `"word/"` or `"[Content_Types].xml"` marker (so arbitrary renamed ZIP archives aren't silently misclassified, or check `PK\x03\x04` + `[Content_Types].xml`) → `{ ext: "docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }`
     - Plain text/JSON/CSV: valid UTF-8 with NO null bytes (`0x00`), NO executable headers (`MZ`, `\x7fELF`), and NO HTML/script payloads (`!/(<\s*script|<\s*html|<!doctype\s+html)/i.test(head)`) → `{ ext: "txt", mime: "text/plain" }`
     - Rejects empty buffer, `MZ` PE executables, `\x7fELF`, `<script>`/HTML files, or unknown binary with `null`.
   - `export function computeSha256(buf: Buffer): string`

2. `backend/src/modules/evidence/evidence.schemas.ts`:
   - `uploadEvidenceSchema`: `{ title: string (2..200), doc_type: "policy" | "screenshot" | "log" | "report" | "config_export", evidence_date: YYYY-MM-DD, expires_at?: YYYY-MM-DD }` (validate `expires_at >= evidence_date` when provided).
   - `verifyEvidenceSchema`: `{ auditor_status: "verified" | "rejected", auditor_note?: string }` (refine: when `auditor_status === "rejected"`, `auditor_note` trimmed length >= 5 is REQUIRED!).

3. `backend/src/modules/evidence/evidence.service.ts` & `evidence.routes.ts`:
   - Export `evidenceRouter` (mounted at `/api/v1/orgs/:orgId/evidence`, `mergeParams: true`).
   - Uses `multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } })`, converting Multer `LIMIT_FILE_SIZE` cleanly into `AppError(413, "FILE_TOO_LARGE", "File exceeds 10 MB limit")`.
   - `GET /` (`requireAuth`, `requireOrgRole()`): lists org's `evidence_artifacts` ordered by `created_at desc`, enriched with `linked_control_count` and `is_expired` boolean (`expires_at < today`).
   - `POST /` (`requireAuth`, `requireOrgRole(["org_admin", "security_lead", "contributor"])`):
     - Validates `req.file` exists (`422 FILE_REQUIRED`) and `uploadEvidenceSchema`.
     - Calls `detectVerifiedFileType(req.file.buffer)` → if `null`, throws `AppError(422, "INVALID_FILE_SIGNATURE", "File content does not match an allowed evidence format")`.
     - Defaults `expires_at` to `evidence_date + 365 days` if omitted.
     - Computes `sha256_hash`, generates `evidenceId = randomUUID()`, uploads to `supabaseAdmin.storage.from("evidence-vault").upload(storagePath, buffer, { contentType: detected.mime, upsert: false })`, inserts `evidence_artifacts` row (`auditor_status: "pending"`), writes `audit_logs` (`EVIDENCE_UPLOADED`), returns `201 { success: true, evidence }`.
     - If DB insert fails after storage upload, best-effort removes uploaded storage object before rethrowing.
   - `GET /:evidenceId/download` (`requireAuth`, `requireOrgRole()`): fetches artifact in `orgId` (`404` if missing), generates 300-second signed URL via `supabaseAdmin.storage.from("evidence-vault").createSignedUrl(artifact.storage_path, 300)`, returns `200 { success: true, downloadUrl, expiresInSeconds: 300, filename: artifact.original_filename }`.
   - `PATCH /:evidenceId/verify` (`requireAuth`, `requireOrgRole(["auditor"])`, `validate({ body: verifyEvidenceSchema })`):
     - Updates `auditor_status`, `auditor_note`, `verified_by: req.user.id`, `verified_at: now()`.
     - Writes `audit_logs` (`EVIDENCE_VERIFIED` or `EVIDENCE_REJECTED`).
     - Supports an optional post-verify callback hook `registerEvidenceVerifiedHook(fn)` (so Task 3 can register control rule re-evaluation cleanly without circular imports!).
     - Returns `200 { success: true, evidence }`.
   - `DELETE /:evidenceId` (`requireAuth`, `requireOrgRole(["org_admin", "security_lead"])`):
     - Fetches artifact in `orgId` (`404` if missing).
     - Checks if any row in `control_assessment_evidence` links this `evidenceId` to a `control_assessments` row whose `assessments.status === "finalized"`; if so → throws `AppError(409, "EVIDENCE_LOCKED", "Cannot delete evidence referenced by a finalized assessment")`.
     - Deletes DB row (`control_assessment_evidence` links on non-finalized assessments cleaned up first, then `evidence_artifacts`), removes storage object, writes `audit_logs` (`EVIDENCE_DELETED`), returns `200 { success: true }`.

## Tests (`backend/tests/m3/evidence.test.ts`)
Build a small Express app mounting `evidenceRouter` + `errorHandler` with mocked `supabaseAdmin` (DB + Storage):
- **Review Focus #1:** Uploading `policy.pdf` containing `MZ...` (PE exe) or `<script>alert(1)</script>` returns `422 INVALID_FILE_SIGNATURE` and never calls `storage.upload`.
- Uploading valid `%PDF-1.7` buffer succeeds (`201`), stores exact `sha256_hash`, defaults `expires_at` to `evidence_date + 365 days`, uploads to `org/<orgId>/evidence/<id>.pdf`.
- `PATCH /:evidenceId/verify`: `contributor` gets `403`; `auditor` rejecting without `auditor_note` gets `422`; `auditor` verifying succeeds (`200`) and writes `audit_logs`.
- **Review Focus #5:** `DELETE /:evidenceId` when linked to a `finalized` assessment returns `409 EVIDENCE_LOCKED` and does not delete DB row or storage file; deleting unfinalized evidence succeeds (`200`).
- `GET /:evidenceId/download` returns signed URL with `expiresInSeconds: 300`.

Run `cd backend; npx vitest run tests/m3/evidence.test.ts; npm run lint` and write report to `.superpowers/sdd/m3/task-2-report.md`.
