# M4 Task 0 - Failed probes must not resolve findings

## Problem
`runPassiveScan` does not fail when the target is down: TLS becomes `available: false`, HTTP becomes `{ error }`, ports come back empty. `scanAsset` (backend/src/modules/assets/asset.service.ts) then marks every earlier open finding missing from the new scan as `resolved`. A site outage therefore "fixes" an expired certificate or an exposed database port, clears EVIDENCE_CONFLICT, and in Task 1 would close POA&M items.

## Required
1. Add a pure function in backend/src/modules/scanner/ : given a finding type, the scan `observations` and the scan profile, return whether that scan could conclusively show the finding is absent. Read each analyzer for the real failure signals; do not guess. Intended rules:
   - TLS certificate/protocol findings: the TLS handshake completed. TLS_UNAVAILABLE: TLS is available now.
   - Header, cookie, HSTS, CORS, banner and redirect-hop findings: the HTTP fetch succeeded.
   - NO_HTTPS_REDIRECT: the redirect probe gave a real answer.
   - DNS findings: the lookup for that record really answered; a timeout or SERVFAIL is not an answer. If the DNS observation cannot tell these apart, extend it.
   - Port findings: profile is passive_plus_ports AND the host was reachable in the same scan (TLS or HTTP worked).
   - Unknown finding types: not conclusive.
2. `scanAsset` resolves an earlier open finding only if it is absent AND conclusive. This replaces the existing passive_only special case. `diff.resolvedFindings` returned and stored must follow the same rule.
3. A finding left open by an inconclusive scan must still count for the asset: check how assessment snapshots read findings by `latest_scan_id` (loadAssetScanContextsFromSnapshots in assessment.service.ts). An outage scan must not make EVIDENCE_CONFLICT disappear or count as a passing scan. Prefer the smallest correct change and explain it in the report.
4. In reevaluateControlAssessmentsById, record the assessment editor BEFORE re-evaluating, so an evaluation error cannot skip the Separation of Duties entry.

## Tests (backend/tests/m4/scan-conclusive.test.ts)
Table test of the pure function for every key of FINDING_CONTROL_MAP; an outage re-scan leaves TLS_EXPIRED and EXPOSED_DB_PORT open; a healthy clean re-scan resolves them; an assessment conflict survives an outage re-scan plus resubmit.

## Rules for every M4 task
- Repo: C:\Users\geral\Documents\code\Projects\webdev\CyberRIsk, branch feat/rework-v2. Spec: docs/superpowers/specs/2026-12-23-assetra-core-features-detail.md (Feature 8, section 1.2). Where the rulings below differ from the plan text, the rulings win.
- Follow existing patterns: supabaseAdmin with organization_id filters on every query, AppError, validate(zod), requireAuth + requireOrgRole, writeAuditLog, status changes filtered on the status that was read (409 INVALID_STATUS_TRANSITION if no row).
- Backend work is test-first, through HTTP routes. Strict types, no any. Few comments, one line at most.
- NEVER run git commit, add, stash, checkout, restore, reset or push. No docker. Never mention any AI tool in code, docs or comments. Do not spawn subagents.
- Finish with the package's full checks (backend: npx vitest run, npm run lint, npm run build; frontend: npx tsc --noEmit, npx eslint on changed paths, npm run build). All exit 0.
- Write a report next to the brief (task-N-report.md) with failing-then-passing test output, and reply in under 15 lines: status, files, test summary, concerns.

