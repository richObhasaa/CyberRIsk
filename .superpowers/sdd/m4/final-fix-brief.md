# M4 final fix wave

Read .superpowers/sdd/m4/final-review.md first: it has the trigger, effect and smallest fix for each finding. This file decides the open points. Where they differ, this file wins.

## Fix (Important)
- I1 Rate limits. Do not use the client address as the main key, and do not set trust proxy.
  - General limiter: key = sha256 of the access cookie (or bearer token), limit 1000 per 15 minutes per key. Requests without a token share one bucket per address with limit 3000.
  - Login and register: key = lower-cased trimmed email, 10 per 15 minutes; missing or non-string email falls back to the address. Refresh: key = sha256 of the refresh cookie, 30 per 15 minutes.
  - Scan limiter: key = organization id, 10 per minute. It must run after the organization is known AND membership is checked, so outsiders cannot use up another organization's limit. For /scanner/quick-scan the organization comes from the body: check how the route authorizes it.
  - Never store or log raw tokens or emails in keys. Prefix keys per limiter.
  - The limiters are skipped when NODE_ENV is test; export what is needed to test the real key functions and one limiter end to end. README: one short paragraph saying that a public deployment should also rate limit by client address at its edge, because the Next.js rewrite hides it.
- I2 httpResponse returns null for 403, 408 and 429 as well as 5xx.
- I3 One shared hostname-compare helper (lower case, no trailing dot, default ports ignored, unparsable = different). Re-verify: compare the new scan's target host with the target host of the ORIGINAL finding's scan; if different, inconclusive with a message saying the asset's address changed. Do the check before scanning, so no pointless scan runs. Snapshot loader: checkedControlCodes = [] when the latest scan's host differs from the snapshot URL's host. scanAsset: also do not resolve earlier findings whose scan had a different target host. Attach: 422 SCAN_TARGET_MISMATCH.
- I4 As in the review: a finding type present in the snapshot's own scan that is open again in a later scan counts. Types that are new since the snapshot stay out.
- I5 Finalized workspace: findings from the frozen copy (fallback live), linked evidence from evidence_snapshot_json, is_expired judged against the finalization date. Keep the response shape.
- I6 trackedInEarlierAudits: any status, leaving out keys that already have an item in this audit; if several match one gap, prefer an active one, then the newest. Update the section text on the page and in the PDF, and the statuses shown.
- I7 On submit from draft, drop assets that are no longer active and record their ids and names in the audit entry. In ScopingPanel start the selection from snapshot assets that are still active, only when the active list really loaded; if it failed to load, say so and disable Save rather than clearing the scope. Tell the user which assets were retired.
- I8 Only this part: discardDraft must check the returned error and log it (console.error with the assessment id, no other data). Do NOT add a delete route.
- I9 After a successful scanAsset or attach, drafts that contain the asset get the new latest_scan_id and are re-evaluated. Use the hook pattern already used for evidence, registered in assessment.service.ts. A hook failure must not fail the scan: log it. Only drafts; submitted and revision_required keep their designed behaviour. It must not overwrite an answer saved at the same time: update only computed fields.
- I10 403 SEPARATION_OF_DUTIES_VIOLATION when the uploader verifies or rejects their own evidence, and when an auditor signs off an item they own. Hide or disable those buttons with a short reason. A clean re-scan may still close an owned item.
- I11 The scan limiter on POA&M reverify, after requireOrgRole.

## Fix (Minor, from the same review)
1, 2, 3, 4 and 5. Leave 6, 7 and 8.

## Also update
swagger.yaml (new 403, 409, 422 and 429 cases), the user manual and README where a statement is no longer true, and the existing tests that relied on the old behaviour (say which and why; do not weaken assertions).

## Rules
- Backend changes test-first through HTTP routes where possible; one test per finding that fails before the fix.
- Then rerun the review's real-Postgres check if its script is still in C:\Users\geral\AppData\Local\Temp\claude\85e5de819d9659e8\a5df30c1-67c8-47b4-ad45-654660a9061a\scratchpad (look for the PGlite harness): the full lifecycle must still pass, and the reproduced findings must no longer reproduce. You may extend the script there.
- No schema change. If one seems necessary, stop and report.
- Strict types, no any, no unrelated refactors, few comments. NEVER run git commit, add, stash, checkout, restore, reset or push. Never open .env files. Never mention any AI coding tool in code, docs or comments. Do not spawn subagents. Do not uninstall packages.
- Finish with all checks: backend npx vitest run, npm run lint, npm run build; frontend npx tsc --noEmit, npx eslint on changed paths, npm run build. All exit 0.
