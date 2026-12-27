### Task 3: Frontend Gap Report + PDF Export, POA&M Tracker & Live Role-Aware Dashboard

**Files:**
- Create: `frontend/app/assessments/[id]/report/page.tsx`
- Create: `frontend/app/poam/page.tsx`
- Modify: `frontend/app/dashboard/page.tsx`
- Modify: `frontend/app/assessments/page.tsx` (add "Carry Forward from Previous Finalized Audit" option + "Needs Fresh Evidence" banner)
- Modify: `frontend/app/lib/pdf.ts`
- Delete: `frontend/app/bot/page.tsx`, `frontend/app/components/ChatbotInterface.tsx` (cleanly deferred to M5)

**Interfaces:**
- Consumes: M4 `/report`, `/poam`, `/poam/:id/reverify`, `/dashboard`, and carry-forward response from `POST /assessments`.
- Produces:
  - `/assessments/[id]/report`: 6-function Current-vs-Target chart, overall risk tier & maturity gap cards, frozen asset snapshot table, conflicts/auditor overrides log, POA&M action table, and **Download Assetra PDF Report** button.
  - `/poam`: Filterable remediation tracker (status, priority, owner), inline status/owner/due-date editors, **"Re-Scan & Verify"** button for scan-backed items, and **"Accept Risk"** modal (`org_admin` only, ≥15-char rationale).
  - `/dashboard`: Live role-aware overview backed by `/api/v1/orgs/:orgId/dashboard` (plus quick link to `/auditor` for `auditor` members).

- [ ] **Step 1:** Build `/assessments/[id]/report` and rewrite `frontend/app/lib/pdf.ts` to export an **Assetra**-branded executive report PDF from real report JSON.
- [ ] **Step 2:** Build `/poam` tracker with re-scan verification feedback and `org_admin`-only Risk Acceptance modal; wire live `/dashboard` metrics and carry-forward creation option in `/assessments`.
- [ ] **Step 3:** Remove legacy `/bot` wrapper page and remove `/bot` link from `Navbar.tsx` (cleanly scoped for M5).
- [ ] **Step 4:** Run `cd frontend; npm run build` — Expected: `✓ Compiled successfully`.


## Rulings and details for this task
- Read the real responses in poam.*, report.* and assessment.* on the backend and type apiClient.ts from them. Do not infer shapes from the plan.
- Charts are inline SVG with text labels, not colour alone; no new dependencies. If the new pdf.ts no longer uses html2canvas, npm uninstall it.
- PDF: jsPDF text and tables from report JSON, not a screenshot; page breaks must not cut rows; long titles wrap.
- The re-scan result has three outcomes to show plainly: fixed, still present, inconclusive (site did not respond, status unchanged).
- Show only the actions the current role may take, matching Task 1's rules; the server stays the authority.
- Auditor page fix: clearing an existing auditor comment sends undefined, so the old comment stays. Send null (update ControlReviewInput).
- Remove /bot from the Navbar and any other link to it.

## User decisions - these override everything above
- Carried-over controls: show a "Carried over - confirm" badge and a Confirm button on ControlCard (sends confirm_carried_over: true through the existing save queue; it must not be lost when coalesced with another edit). Count unconfirmed controls in the header and block Submit with a visible reason. Changing the answer also confirms it.
- Auditor sign-off on a POA&M item opens a modal with a required reason (at least 15 characters). Show the stored reason, who and when on closed items.
- Contributors see only the status control on their own items; owner and due date are read-only for them.
- Show due dates and an Overdue marker on active items, plus an overdue filter.
- If the report says poamGenerationMissing, show a clear warning and, for org_admin and security_lead, a "Create remediation items" retry button.
- No draft report: before finalization the report page explains it becomes available once the audit is finalized.

## Backend response notes from Tasks 1-2 (exact shapes: task-1-report.md and task-2-report.md in this folder)
- "Needs fresh evidence" banner: use needsFreshEvidence from GET /assessments/:id in the workspace, so every teammate sees it, listing each file and its controls. Also show the lists from carryForwardSummary right after creation.
- Report: show trackedInEarlierAudits in its own section ("Tracked in another audit": the match can also come from a later audit, so do not say "earlier"; link to that audit's report by assessment_id) in the page and the PDF. If frozen.findings or frozen.executiveSummary is false, say that this part was calculated now, not at finalization.
- POA&M items in the report are live: label them "Current status".

## Rules for every M4 task
- Repo: C:\Users\geral\Documents\code\Projects\webdev\CyberRIsk, branch feat/rework-v2. Spec: docs/superpowers/specs/2026-12-23-assetra-core-features-detail.md (Feature 8, section 1.2). Where the rulings below differ from the plan text, the rulings win.
- Follow existing patterns: supabaseAdmin with organization_id filters on every query, AppError, validate(zod), requireAuth + requireOrgRole, writeAuditLog, status changes filtered on the status that was read (409 INVALID_STATUS_TRANSITION if no row).
- Backend work is test-first, through HTTP routes. Strict types, no any. Few comments, one line at most.
- NEVER run git commit, add, stash, checkout, restore, reset or push. No docker. Never mention any AI tool in code, docs or comments. Do not spawn subagents.
- Finish with the package's full checks (backend: npx vitest run, npm run lint, npm run build; frontend: npx tsc --noEmit, npx eslint on changed paths, npm run build). All exit 0.
- Write a report next to the brief (task-N-report.md) with failing-then-passing test output, and reply in under 15 lines: status, files, test summary, concerns.

