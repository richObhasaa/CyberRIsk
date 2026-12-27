# SDD ledger - plan: docs/superpowers/plans/2026-12-24-assetra-m4-reports-poam-carryforward-docs.md
Status: PREPARED, NOT STARTED. Base commit 424ce8f on feat/rework-v2.
Models: Opus orchestrates and reviews; Sonnet at medium effort implements. No commits without the user's explicit permission for that milestone; no AI attribution. Track diffs with snap.sh.
Order: Task 0 -> 1 -> 2 -> 3 -> 4, sequential (0-2 share assessment.service.ts / asset.service.ts; 3 consumes 1-2 responses; 4 documents the final routes).

## Pre-flight
| Pair / task | Checked | Finding |
|---|---|---|
| 1 vs M2 scanner | reverify closes an item when the finding is absent | scanAsset also marks findings resolved when a probe FAILED (site down). Task 0 added |
| 1 vs M3 finalize | POA&M generation on finalize | hook runs after the irreversible status change; a throw gives 500 and no retry path. Ruling R1 |
| 1 vs schema 005 | dedupe by (asset, finding_type) / control | poam_items has neither column; join through scan_finding_id and control_assessment_id. No migration |
| 1 vs spec 8.2 / 1.2 | who may close or edit | plan limits auditor sign-off to manual items, spec allows it for all. Ruling R3 |
| 2 vs M2 | report must be frozen | asset_scan_findings.status changes on later scans, so a report read live would drift. Ruling R4 |
| 2 vs M3 submit | carry-forward of N/A controls | plan copies is_applicable but not na_justification; submit would reject it. Ruling R5 |
| 2 vs createAssessment | multi-step create | a failure midway leaves a draft that blocks retry with PERIOD_OVERLAP. Fixed in Task 2 |
| 2 vs 4 | legacy routes return 404 | already unmounted; only dead files, env var and openai dependency remain |
| 3 vs package.json | charts | recharts is not installed; use inline SVG. html2canvas only used by the old pdf.ts |
| 4 vs 3 | user manual / brand | all "CyberRisk" strings are in user-manual, ChatbotInterface (deleted in 3) and FillingFormsSection (deleted in 4) |

## Rulings
R1: Finalize never fails because of POA&M generation. The hook error is caught and written to audit_logs as POAM_GENERATION_FAILED; an idempotent POST /orgs/:orgId/poam/generate {assessment_id} (org_admin, security_lead) re-runs it. - finalize cannot be repeated - cost if wrong: one extra small route.
R2: Active = open, in_progress, pending_reverify. An accepted_risk or remediated item from an EARLIER assessment does not suppress a new one, so accepted risks are re-decided each audit. Within the SAME assessment any status suppresses. - spec 8.1 says "active" - cost if wrong: repeat accept-risk clicks each period.
R3: Auditor may sign off any item, only from pending_reverify. Scan-backed items may also close by a clean, conclusive re-scan started by any role that may scan. - spec 8.2 outranks the plan - cost if wrong: narrower permission.
R4: At finalization freeze open findings into assessment_asset_snapshots.snapshot_json.open_findings and the summary into assessments.executive_summary (column exists). Report is 409 ASSESSMENT_NOT_FINALIZED before that. - cost if wrong: no draft preview.
R5: Carry na_justification as well. Source must be finalized, same org, same framework. Explicit asset_ids override carried assets.

## User decisions (2026-12-24) - these outrank the spec, plan and earlier rulings
U1: Accepted risks are asked again each audit (confirms R2).
U2: Auditor may close any item without a clean scan, but a written reason is mandatory and stored (changes R3).
U3: Failed POA&M generation: audit stays finalized, admins/leads get a retry (confirms R1); needs a UI button.
U4: Gap report only after finalizing (confirms R4).
U5: Carried-over answers must each be confirmed or changed before submit (new column).
U6: Default due dates from finalization: critical 15, high 30, medium 90, low 180 days; editable.
U7: Contributors change status only on their own items, never owner or due date (narrower than spec 1.2).
U8: Run all M4 tasks with a review after each, then STOP and ask before committing. Commit is NOT approved.
Migration ruling: one new file 007_poam_resolution_and_carry_forward.sql, created in Task 1 with all columns; 001-006 stay untouched because the user may already have applied them.
Status: STARTED. Task 0 base tree: 1adbab017680862d2a5ffea5a29880c39bdc6019
Task 0 reported DONE_WITH_CONCERNS; tree ce5756ae15d48b7d22fab066b12c7512f7f4328c
Task 0: fix round 1/5 dispatched - I1 row cap / id lists in loader and resolver; I2 unchecked scan counts as passing. Rest approved.
Ruling R6: a scan proves a control only if its probe actually answered (checkedControlCodes) - narrows spec 6.1's passing-scan definition, which assumed the probes ran - cost if wrong: some claims need evidence until a full scan succeeds. CTRL-NET-EXPOSURE now needs a DNS-verified domain to pass by scan alone.
Task 0: minor (deferred): NO_HTTPS_REDIRECT fixed by closing port 80 can never be confirmed by scan; auditor closes it with a reason (U2).
Task 0: fix round 1/5 (2 addressed, 0 open; tree 09d122f2)
Task 0: COMPLETE, review clean, 246/246 tests, tsc 0 (rerun by controller). Uncommitted.
Task 0: accepted: non-scanner controls (e.g. CTRL-IAM-MFA) can no longer pass by scan - correct, no scan checks them.
Task 0: minor (deferred): snapshot loader pages through all scans of in-scope assets for timestamps; cost grows with scan history.
Task 1: dispatched. Base tree 09d122f2388fe910e42207a050575d727255825e
Task 1: reported DONE_WITH_CONCERNS (tree 95df32ec, 272/272 rerun by controller). Fix round 1/5 dispatched - I1 failure flag must survive a DB outage; I2 generate not idempotent over time; I3 partial unique indexes in 007.
Ruling R7: POA&M generation is "missing" when a finalized assessment has no POAM_GENERATED audit entry - cost if wrong: audits finalized before M4 also show the retry button, which is useful.
Task 1: minor (deferred): changing an asset's URL and re-scanning can close findings that belonged to the old URL.
Task 1: fix round 1/5 (3 addressed, 0 open; tree c6f11795)
Task 1: COMPLETE, review clean, 277/277 tests, tsc 0 (rerun by controller). Uncommitted.
Task 2: dispatched. Base tree c6f11795a088428a2a289743f0fe14d86403830d
Task 2: reported DONE (tree 4b5fdb19, 295/295 rerun by controller). Fix round 1/5 dispatched - I1 list expired/rejected evidence and expose needsFreshEvidence in the workspace; I2 report must show items already tracked by earlier audits.
Task 2: accepted: executive_summary written in the finalizing update; an auto-excluded control that still holds an old claim also needs confirming (stricter than the brief).
NOTE FOR USER: backend now needs migration 007 before it runs - every assessment query selects carried_over_unconfirmed.
Task 2: minor (deferred): axios, mammoth, pdf-parse, tesseract.js are unused after the chatbot removal; ask the user before uninstalling.
Task 2: fix round 1/5 (2 addressed, 0 open; tree 82776359)
Task 2: COMPLETE, review clean, 298/298 tests, tsc 0 (rerun by controller). Uncommitted.
Ruling R8: trackedInEarlierAudits also matches LATER audits when an old report is opened, so the UI label is "Tracked in another audit" with that audit's title/date, not "earlier".
Ruling R9: Task 3 split into 3a (API types, report page, PDF, /poam) and 3b (dashboard, carry-forward, confirm step, auditor comment, bot removal), sequential because both touch apiClient.ts.
Task 3a: dispatched. Base tree 8277635962c652f026b3d18df45ecfb34b451d5b
Task 3a reported DONE_WITH_CONCERNS; tree 6e28939a4800434587719aca225a6186ed705975
Task 3a: fix round 1/5 dispatched - I1 maturity rounding hides the 2.5 cap; I2 successful re-scan result vanishes with the filter; I3 members API lacks names, PDF says "You"; I4 PDF truncates auditor text; I5 no date on accepted risks.
Ruling R10: members endpoint returns full_name and email to every member of the same org - needed to assign and read ownership - cost if wrong: emails visible inside the org; flag to the user.
Task 3a: minor (deferred): PDF fonts draw Latin letters only; other scripts and emoji print as "?".
Task 3a: fix round 1/5 (5 addressed, 0 open; tree cbaf7b3c)
Task 3a: COMPLETE, review clean, 299/299 backend tests, tsc 0 both (rerun by controller); PDF renders inspected. Uncommitted. Not browser-tested.
Task 3a: carried into 3b: failed member lookup labels everyone "Former member" (page and PDF).
Task 3b: dispatched. Base tree cbaf7b3c78a9cb4fdaeff5da9f4fb8f483d366e8
Pre-existing eslint errors in bot, ChatbotInterface, FlipFeatureCard, landingBackground, user-manual - not from M4; two of those files are deleted or rewritten in 3b/4.
Task 3b reported DONE_WITH_CONCERNS; tree cb5616c4166492128caf3fe5f0b53b684722b46f
Task 3b: reviewed (tree cb5616c4; tsc 0, build 0 rerun). Fix round 1/5 dispatched - I1 stale reload can revert a saved answer (pre-existing since M3); I2 contributor assignment ignored in the workspace (pre-existing since M3).
Task 3b: minor (deferred): dashboard overdue tile opens /poam unfiltered; new-audit dates default to today, so carrying forward often hits PERIOD_OVERLAP until the dates are changed.
Task 3b: fix round 1/5 (2 addressed, 0 open; tree 065952e1)
Task 3b: COMPLETE, review clean, tsc 0, eslint 0 on M4 paths (rerun by controller). Uncommitted. Not browser-tested.
Task 4: dispatched. Base tree 065952e10c66e9704964c36a113023e244885fa4
After Task 4: whole-M4 final review (diff 1adbab01..HEAD tree), then ask the user before committing.
Task 4 reported DONE_WITH_CONCERNS; tree db12bacd4c2d73d66d45167429600bb8edc02586
Task 4: COMPLETE, review clean, 314/314 tests, both builds 0 (rerun by controller; tree db12bacd). Uncommitted.
Final review: candidate findings from Task 4 report - reverify and domain verify outside scanRateLimiter; evidence verify has no SoD check; phone width hides the top menu (Navbar).
Final review: candidate from controller - rate limits key on req.ip but the browser reaches the API through the Next.js proxy, and trust proxy is not set, so all users may share one limit (10 logins/refreshes per 15 min, 300 calls per 15 min).
Final review: dispatched, fresh Opus reviewer. Diff 1adbab01..db12bacd.
Final review: Fix first - 0 Critical, 11 Important, 8 Minor (final-review.md). All 11 accepted by controller.
Ruling R11: rate limits key on identity (token, email, organization), not address, with raised general limits - the proxy hides addresses - cost if wrong: someone can lock one account's login for 15 minutes; a public deployment still needs an edge limit.
Ruling R12: nobody verifies evidence they uploaded or signs off an item they own - extends spec 1.3 - cost if wrong: a one-auditor organization needs a second auditor in those cases.
Ruling R13: delete-draft (rest of I8) is a new feature - ask the user.
Final fix wave: dispatched, one Sonnet agent. Base tree db12bacd4c2d73d66d45167429600bb8edc02586
Final fix wave reported DONE; tree 5d4bc27a800eab8c013762c7072c90aa16f5ef22
Final fix wave: re-reviewed by controller - I1-I7, I9-I11 and Minor 1-5 ADDRESSED; I8 cleanup logging done, delete route awaiting user (tree 5d4bc27a; 354/354, lint, both builds, tsc rerun).
Final: minor (deferred): after an asset's address changes, its old findings can no longer be cleared by scanning; a conflict then needs an auditor override, or retire the asset and register the new address. scan history may still list them as resolved in diff_json (display only: the filter there does not compare addresses).
M4: COMPLETE, awaiting user permission to commit.
Committed d5c025a..7157154 on user permission; clean npm ci + 354/354 + builds pass.
