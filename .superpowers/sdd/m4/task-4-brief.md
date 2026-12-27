### Task 4: Synchronized OpenAPI Spec (`swagger.yaml`), Assetra User Manual & README

**Files:**
- Modify: `backend/swagger.yaml`
- Modify: `frontend/app/user-manual/page.tsx`
- Delete: `frontend/app/components/FillingFormsSection.tsx` (legacy OWASP manual component)
- Modify: `README.md`
- Test: `backend/tests/m4/docs-parity.test.ts`

**Interfaces:**
- Produces: 100% route parity between `backend/swagger.yaml` (`/api/v1/*`) and mounted Express routes; accurate **Assetra** User Manual documenting multi-org RBAC, Asset Registry + DNS domain verification, passive scanning, Evidence Vault, 6-function NIST CSF 2.0 workspace, Auditor Review, and POA&M.

- [ ] **Step 1:** Rewrite `backend/swagger.yaml` to document every `/api/v1/*` route, cookie auth (`CookieAuth`), request/response schemas, and error codes (`401`, `403`, `409`, `422`).
- [ ] **Step 2:** Rewrite `frontend/app/user-manual/page.tsx` and `README.md` for **Assetra** (local dev instructions, Supabase migration/seed run order, env vars, architecture overview, and M5 Future Work note).
- [ ] **Step 3:** Write `backend/tests/m4/docs-parity.test.ts` verifying `backend/swagger.yaml` contains all `/api/v1/` route groups (`auth`, `orgs`, `domains`, `assets`, `scanner`, `evidence`, `frameworks`, `assessments`, `auditor`, `poam`, `dashboard`) and contains zero occurrences of `"CyberRisk"`.
- [ ] **Step 4:** Run full verification across both packages:
  - `cd backend; npx vitest run; npm run lint; npm run build`
  - `cd frontend; npm run build`
  - Expected: 100% tests PASS, both builds PASS with 0 errors.

## Rulings and details for this task
- The parity test must compare real mounted Express routes (method and path) with swagger.yaml in both directions, not only search for group names.
- Document only behaviour that exists in the code. README setup must match backend/src/config/env.ts, the 001..006 migrations plus seed, and the private evidence-vault bucket.
- No "CyberRisk" left in frontend/app, backend/src, backend/swagger.yaml or README.md.

## User decisions - these override everything above
- Document migration 007 in the run order, the default due dates (15 / 30 / 90 / 180 days), the yearly re-decision of accepted risks, mandatory auditor close reasons, and the carried-over confirmation step.

## Notes from Tasks 0-3
- Landing page (frontend/app/page.tsx): the card "AI-Driven Security Chatbot" advertises a removed feature. Replace it with a feature that exists, and check every other claim on that page against the code. Do not redesign the page.
- Behaviour to document: a scan proves a control only if it really checked it (network exposure needs a DNS-verified domain); a re-scan of an unreachable site is inconclusive and closes nothing; evidence is locked while its assessment is submitted, or while its control is locked in a revision; the gap report exists only after finalization; members of an organization can see each other's name and email.
- Exact routes and shapes: task-1-report.md, task-2-report.md and the source. The source wins.
- Run order for a new database: migrations 001 to 007, then seed/001_nist_csf_2_seed.sql. An existing M3 database only needs 007.

## Rules for every M4 task
- Repo: C:\Users\geral\Documents\code\Projects\webdev\CyberRIsk, branch feat/rework-v2. Spec: docs/superpowers/specs/2026-12-23-assetra-core-features-detail.md (Feature 8, section 1.2). Where the rulings below differ from the plan text, the rulings win.
- Follow existing patterns: supabaseAdmin with organization_id filters on every query, AppError, validate(zod), requireAuth + requireOrgRole, writeAuditLog, status changes filtered on the status that was read (409 INVALID_STATUS_TRANSITION if no row).
- Backend work is test-first, through HTTP routes. Strict types, no any. Few comments, one line at most.
- NEVER run git commit, add, stash, checkout, restore, reset or push. No docker. Never mention any AI tool in code, docs or comments. Do not spawn subagents.
- Finish with the package's full checks (backend: npx vitest run, npm run lint, npm run build; frontend: npx tsc --noEmit, npx eslint on changed paths, npm run build). All exit 0.
- Write a report next to the brief (task-N-report.md) with failing-then-passing test output, and reply in under 15 lines: status, files, test summary, concerns.

