# M3 Task 2 Report — Reusable Org Evidence Vault (`modules/evidence`)

## Status
DONE

## Files Created
- `backend/src/modules/evidence/magicBytes.ts`
  - `VerifiedFileType` interface (`ext: "pdf" | "png" | "jpg" | "docx" | "txt"`, `mime: string`).
  - `detectVerifiedFileType(buf: Buffer): VerifiedFileType | null` — rejects empty buffers, `MZ` PE headers, and `\x7fELF` headers first; detects PDF (`%PDF-`), PNG (`89 50 4E 47 0D 0A 1A 0A`), JPEG (`FF D8 FF`), DOCX (`PK\x03\x04` plus `word/` or `[Content_Types].xml`), and plain text/JSON/CSV (strict UTF-8 via `TextDecoder("utf-8", { fatal: true })`, no null bytes, no `<\s*script`, `<\s*html`, or `<!doctype\s+html`).
  - `computeSha256(buf: Buffer): string`.
- `backend/src/modules/evidence/evidence.schemas.ts`
  - `isoDateSchema` (regex + UTC round-trip calendar validation).
  - `evidenceIdParamsSchema` (`orgId`, `evidenceId` UUIDs).
  - `uploadEvidenceSchema` (`title` 2..200, `doc_type` enum, `evidence_date`, optional `expires_at >= evidence_date`).
  - `verifyEvidenceSchema` (`auditor_status: "verified" | "rejected"`, optional `auditor_note` required with trimmed length >= 5 when `auditor_status === "rejected"`).
- `backend/src/modules/evidence/evidence.service.ts`
  - Exports `EVIDENCE_BUCKET = "evidence-vault"`, `MAX_EVIDENCE_FILE_BYTES = 10 * 1024 * 1024`, `SIGNED_URL_EXPIRES_SECONDS = 300`, `registerEvidenceVerifiedHook(fn)` (returns unsubscribe callback).
  - `listEvidence(orgId)` — ordered by `created_at desc`, enriched with `linked_control_count` and `is_expired` (`expires_at < today`).
  - `uploadEvidence(...)` — magic-byte verification (`422 INVALID_FILE_SIGNATURE`), deterministic storage path `org/${orgId}/evidence/${evidenceId}.${ext}`, SHA-256 hash, sanitized basename for `original_filename`, default `expires_at = evidence_date + 365 days` (UTC), best-effort storage cleanup if DB insert fails, `audit_logs` entry `EVIDENCE_UPLOADED`.
  - `createEvidenceDownloadUrl(...)` — 300-second signed URL from private `evidence-vault` bucket (`404 EVIDENCE_NOT_FOUND` if missing).
  - `verifyEvidence(...)` — updates `auditor_status`, `auditor_note`, `verified_by`, `verified_at`; writes `EVIDENCE_VERIFIED` / `EVIDENCE_REJECTED` audit log; awaits registered post-verify hooks.
  - `deleteEvidence(...)` — checks `control_assessment_evidence` -> `control_assessments` -> `assessments` for `status === "finalized"` (`409 EVIDENCE_LOCKED`); also maps Postgres finalized-evidence trigger exception to `409 EVIDENCE_LOCKED` to handle race conditions; deletes non-finalized link rows first (`ON DELETE RESTRICT`), deletes `evidence_artifacts` row, removes storage object (warning logged on cleanup failure in non-test), writes `EVIDENCE_DELETED` audit log.
- `backend/src/modules/evidence/evidence.routes.ts`
  - Exports `evidenceRouter` (`Router({ mergeParams: true })`) for mounting at `/api/v1/orgs/:orgId/evidence`.
  - `GET /` (`requireAuth`, `requireOrgRole()`).
  - `POST /` (`requireAuth`, `requireOrgRole(["org_admin", "security_lead", "contributor"])`, Multer memory storage with 10 MB cap -> `413 FILE_TOO_LARGE`, `422 FILE_REQUIRED`, `validate({ body: uploadEvidenceSchema })`).
  - `GET /:evidenceId/download` (`requireAuth`, `requireOrgRole()`, `validate({ params: evidenceIdParamsSchema })`).
  - `PATCH /:evidenceId/verify` (`requireAuth`, `requireOrgRole(["auditor"])`, `validate({ params: evidenceIdParamsSchema, body: verifyEvidenceSchema })`).
  - `DELETE /:evidenceId` (`requireAuth`, `requireOrgRole(["org_admin", "security_lead"])`, `validate({ params: evidenceIdParamsSchema })`).
- `backend/tests/m3/evidence.test.ts`
  - 11 tests covering magic-byte detection, SHA-256, spoofed `policy.pdf` (`MZ` and `<script>`), valid `%PDF-1.7` upload + default expiry + storage path, DB-failure storage rollback, 10 MB `413 FILE_TOO_LARGE`, `GET /` enrichment, `PATCH /:evidenceId/verify` RBAC + rejection note validation + audit log + hook, `DELETE /:evidenceId` `409 EVIDENCE_LOCKED` vs unfinalized delete, and `GET /:evidenceId/download` 300s signed URL.

## Verification
Command: `Set-Location backend; npx vitest run tests/m3/evidence.test.ts; npm run lint`
- `vitest`: `1 passed (1)`, `11 passed (11)` (`Duration 2.74s`, exit code `0`).
- `npm run lint` (`tsc --noEmit`): exit code `0`, 0 errors.

## Boundaries & Notes
- Did not touch `backend/src/index.ts`, `backend/src/engine/**`, or any other existing files.
- Task 3 should mount `evidenceRouter` at `/api/v1/orgs/:orgId/evidence` and optionally wire `registerEvidenceVerifiedHook(...)` for control rule re-evaluation.
- No git commits/pushes and no docker commands were run.
- Minor note: `listEvidence` queries `control_assessment_evidence` by `evidence_id IN (...)` scoped implicitly by the org's `evidenceIds` (since `evidence_artifacts` was already filtered by `organization_id`).
