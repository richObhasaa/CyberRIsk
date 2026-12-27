# Assetra Audit Remediation Plan (High #1–4 & Medium #5–14)

**Goal:** Remediate all 4 High and 10 Medium findings from `.superpowers/sdd/audit-2026-12-24.md`, enforcing mandatory per-control auditor review before finalization.

**Architecture:** Cleanly split backend fixes across scanner/IP hardening, auth/org hardening, and assessment lifecycle + audit logging, followed by OpenAPI parity sync and frontend security headers, auth flows, mobile navigation, and workspace/auditor/report UI updates. No database migration is required; all tables, cascades, and audit-log columns already exist.

**Tech Stack:** Express 4, TypeScript, Zod, Supabase JS, Vitest, Next.js 16, React 19, Tailwind CSS, jsPDF.

**Spec:** `.superpowers/sdd/audit-2026-12-24.md` + user decision: *"fix the four high and medium issues and auditor must decide on every control before finalizing"*.

## Global Constraints
- Never run `git commit`, `git push`, or `docker` commands automatically.
- Keep `backend/swagger.yaml` in 100% parity with mounted Express routes (`docs-parity.test.ts`).
- Preserve existing `createSupabaseUserClient` mock compatibility across test files and `.superpowers/sdd/pg-harness/`.
- No AI attribution anywhere in code, docs, or comments.

## Review Focus
1. Concurrent `attach-asset` calls on the same unattached scan must never move or double-attach a scan (conditional `.is("asset_id", null)` update).
2. Withdrawing a submitted assessment back to draft must clear prior per-control auditor approvals/overrides so edited answers cannot inherit stale approvals.
3. Redirect hops during unverified Quick Scan / Asset Scan must not escape `STANDARD_WEB_PORTS` to arbitrary ports (e.g. `http://attacker:80` -> `302 http://victim:3306`).
4. DNS parent-domain fallback must never query public suffixes/TLDs (e.g. `co.uk`, `com`) and must keep `answered.* = false` when any lookup times out or SERVFAILs before a match is found.
5. `POST /auth/refresh` must only clear auth cookies on definite invalid/revoked token errors (400/401/403), never on transient 429/5xx/network failures.

---

### Task 1: Dependency Upgrades (High #4)
- Upgrade `backend` runtime/dev vulnerable deps (`npm audit fix`, upgrade `zod` to `^4.6.7`, update `validate.ts` and `asset.schemas.ts` for Zod v4 compatibility).
- Upgrade `frontend` vulnerable deps (`next@^16.5.3`, `eslint-config-next@^16.5.3`, `jspdf@latest`, `npm audit fix`).
- Verify `npm audit --omit=dev` shows 0 vulnerabilities in both apps, and tests + builds pass.

### Task 2: Scanner, Ports, DNS & Client IP Hardening (High #1, Medium #9, #11)
- Create `backend/src/middleware/clientIp.ts` (`parseTrustProxy`, `getClientIp`).
- Update `backend/src/config/env.ts` (`TRUST_PROXY` default `"loopback"`).
- `scanner.routes.ts`: reject `attach-asset` if `scan.asset_id !== null` (`409 SCAN_ALREADY_ATTACHED`) + conditional `.is("asset_id", null)` update; restrict `/quick-scan` ports to `{80, 443, 8080, 8443}` unless verified domain (`403 PORT_REQUIRES_VERIFIED_DOMAIN`).
- `ssrfGuard.ts` / `scanner.service.ts` / `asset.service.ts`: enforce `allowedPorts` on initial URL and redirect hops whenever domain is unverified.
- `dns.analyzer.ts`: add parent-domain fallback for SPF, DMARC (`_dmarc`), and CAA.

### Task 3: Auth, IP Forwarding, Password Flows, Invites & Audit Log Read (High #3, Medium #6, #7, #8)
- `supabase.ts`: `createSupabaseUserClient(accessToken?, { clientIp? })` uses `SUPABASE_SECRET_KEY` + `Sb-Forwarded-For` when `clientIp` is valid.
- `auth.routes.ts` / `auth.schemas.ts` / `rateLimit.ts`: propagate 429/503; clear cookies on refresh only on definite invalid token; add `POST /forgot-password`, `POST /reset-password`, `POST /change-password`, `POST /resend-confirmation`.
- `org.routes.ts` / `org.service.ts` / `org.schemas.ts`: add `DELETE /:orgId/invites/:inviteId`; void other open invites for email on `acceptInvite` and `removeMember`; add `GET /:orgId/audit-logs` (`org_admin`, `security_lead`, `auditor`).
- `auditLog.service.ts`: add `listOrgAuditLogs`.

### Task 4: Auditor Mandatory Review Gate, Assessment Audit Logs, Scope Visibility, Draft Delete & Withdraw (High #2, Medium #7, #12, #14)
- `assessment.service.ts`:
  - `finalizeAssessment`: require zero controls with `auditor_review_status === "pending"` (`409 UNREVIEWED_CONTROLS_PENDING`).
  - `updateControlAssessment`, `linkEvidenceToControl`, `unlinkEvidenceFromControl`: write audit log entries (`CONTROL_ASSESSMENT_UPDATED`, `CONTROL_EVIDENCE_LINKED`, `CONTROL_EVIDENCE_UNLINKED`) with client IP.
  - `getAssessmentDetail`: include `open_findings_count` on `assetSnapshots` and return `excludedProdAssets` (active prod assets excluded from scope + open/high finding counts).
  - Add `deleteAssessment` (draft only) and `withdrawAssessment` (submitted -> draft, clears `submitted_*` and resets per-control auditor review state).
- `assessment.routes.ts`: mount `DELETE /:id` and `POST /:id/withdraw`; pass `getClientIp(req)`.
- `report.service.ts`: include `reviewSummary` (`totalControls`, `reviewedControls`, `approvedControls`, `overriddenControls`, `notApplicableControls`).

### Task 5: Express Proxy Config, Client IP Wiring, OpenAPI Parity & Test Updates
- `backend/src/index.ts`: `app.set("trust proxy", parseTrustProxy(ENV.TRUST_PROXY))`.
- Use `getClientIp(req)` across `asset.routes.ts`, `domain.routes.ts`, `evidence.routes.ts`, `poam.routes.ts`.
- Update `backend/swagger.yaml` and `backend/tests/m4/docs-parity.test.ts`.
- Update existing test helpers where `finalizeAssessment` previously left controls `pending`.

### Task 6: Frontend Security Headers, Open Redirect, Auth Flows & Mobile Navbar (Medium #5, #8, #10, #13)
- `frontend/next.config.ts`: `poweredByHeader: false` + CSP, HSTS, X-Frame-Options, X-Content-Type-Options, Referrer-Policy, Permissions-Policy.
- `frontend/app/lib/apiClient.ts`: fix `safeNextPath` with URL origin comparison + backslash/control-char rejection; add new API client methods & types.
- `frontend/app/auth/page.tsx`: Forgot Password & Resend Confirmation flows.
- Create `frontend/app/auth/reset-password/page.tsx` and `frontend/app/components/ChangePasswordModal.tsx`.
- `frontend/app/components/Navbar.tsx`: responsive mobile drawer with org switcher, links, Audit Log, Change Password, Logout.

### Task 7: Members, Audit Log, Assessments, Auditor & Report/PDF UI (High #2, Medium #6, #7, #12, #14)
- `frontend/app/org/members/page.tsx`: Cancel Invite button + Audit Log link.
- Create `frontend/app/org/audit-log/page.tsx`: filterable, paginated org audit log viewer.
- `frontend/app/assessments/page.tsx` & `frontend/app/assessments/[id]/page.tsx`: Delete Draft and Withdraw Submission controls with confirmation modals.
- `frontend/app/auditor/[assessmentId]/page.tsx`: review progress counter, pending-control finalize blocker, in-scope assets list, excluded production assets warning banner, team implementation notes display, finalized report link.
- `frontend/app/assessments/[id]/report/page.tsx` & `frontend/app/lib/pdf.ts`: display `reviewSummary` reviewed control counts.

### Task 8: Verification, Local Postgres Harness & Live Header Verification
- Run `npm audit --omit=dev`, `lint`, `build`, `test` across backend and frontend.
- Run `.superpowers/sdd/pg-harness/audit.test.ts` with assertions verifying all attack vectors are blocked.
- Start production Next.js server temporarily to verify live HTTP security headers and new routes, then stop it.
- Run `ponytail-review` over the full diff.
