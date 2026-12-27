# M4 final fix wave - report

Nothing is committed. Raw outputs are in `.superpowers/sdd/m4/ff/` (`*-before.txt` are the failing runs, `pg-after.txt` the real-Postgres run, `life.test.ts` and `rl.test.ts` the harness copies).
New backend tests: `backend/tests/m4/final-fixes.test.ts` (HTTP, 26 tests), `backend/tests/m1/rate-limit.test.ts` (9 tests), plus 5 cases added to `backend/tests/m4/scan-conclusive.test.ts`.

## I1 Rate limits
- Change: `middleware/rateLimit.ts` rewritten. General limiter keyed by sha256 of the access token (cookie or bearer), 1000 per 15 min; no token: one bucket per address, 3000. Login and register: separate limiters keyed by sha256 of the lower-cased trimmed email, 10 per 15 min, address fallback when the email is missing or not a string. Refresh: sha256 of the refresh cookie, 30 per 15 min. Scan: `scan:org:<id>`, 10 per minute, read from `req.orgMembership`. Keys are prefixed per limiter and never hold a raw token or email. `trust proxy` is not set. Skipped when NODE_ENV is test, as before. `buildApiRateLimiter`, `buildEmailRateLimiter`, `buildRefreshRateLimiter`, `buildScanRateLimiter` and the key functions are exported. `REFRESH_COOKIE_NAME` moved to `requireAuth.ts` (avoids an import cycle); `extractAccessToken` exported.
- `/scanner/quick-scan` took the organization from the body and checked membership inside the handler. It now runs `requireAuth`, `validate`, a `requireBodyOrgMember` step (same 403 ORG_ACCESS_DENIED), then `scanRateLimiter`, so outsiders never touch an organization's counter.
- README: short "Rate limits" paragraph (edge limiting by client address on a public deployment). swagger intro rewritten.
- Test before: could not run, the key functions and builders did not exist. The review's reproduction (5 clients behind Next's `proxyRequest` shared one counter) is the failing case.
- Test after: `tests/m1/rate-limit.test.ts` 9/9 (keys, no raw secrets in keys, login lockout of one email only, per-token, per-refresh-cookie, per-organization); `final-fixes` "I1" proves the quick-scan limiter runs only after the member check.
- Real run (PGlite harness, Next's own `proxyRequest`): `login 11 tries same email [200 x10, 429] | other email 200`; `api token A x5 (limit 4) [200,200,200,200,429] | token B 200`.

## I2 Block pages
- Change: `scanner/conclusive.ts` `httpResponse` also returns null for 403, 408, 429 (401 and 404 stay usable).
- Before (unit): `does not trust a 403/408/429 block page ...` 3 failed. After: 85/85 in the file. HTTP test (403 re-scan leaves the item open, inconclusive) passes.
- Real run: `reverify on 403 [verified false, inconclusive true, status "open"]` (before the fix the review got verified: true and `remediated`).

## I3 Scan of another host
- Change: new `scanner/targetHost.ts` `isSameScanTarget` (lower case, trailing dot removed, default port ignored, non-default port counts, unparsable or missing = different). Used in four places:
  - Re-verify (`poam.service.ts`): compares the asset's current URL with the ORIGINAL finding's scan `target_url` before scanning. A different host returns `inconclusive` with a message about the changed address, `scan: null`, and no scan runs. After scanning it checks `scan.target_url` too. A retired asset or an asset without a URL still gets the old errors from `scanAsset`. The inconclusive message for block or error pages was reworded.
  - Snapshot loader: `checkedControlCodes` is `[]` when the latest scan's host differs from the snapshot URL's host.
  - `scanAsset`: the resolve step now selects the open findings (paged), keeps only those whose scan had the same target as the new scan, and resolves those by id.
  - Attach with `existing_asset_id`: 422 `SCAN_TARGET_MISMATCH`.
- Frontend: `PoamReverifyResult.scan` is nullable; the re-scan notice and outcome card show the server's `message`.
- Before (4 failed): `re-verify inconclusive ... expected scan null`, `UNVERIFIED_CLAIM not raised` (`expected [] to include`), `old finding resolved by other-host scan` (`expected false to be true`), `attach 201 instead of 422`. After: all pass.
- Real run: `reverify after URL change [false,"open"]`; `claim 5, no evidence, url never scanned [2.5,["UNVERIFIED_CLAIM"]]` (was no flag, effective 5); `attach foreign-site scan [422,"SCAN_TARGET_MISMATCH"]`.

## I4 Finding that comes back
- Change: loader also reads the finding types of the snapshot's own scan (any status, paged) and accepts open findings from later scans of those types; the newest row per type wins; new types stay out.
- Before: `is kept in the final audit when the snapshot scan had it` failed (`expected 200 to be 409`, finalize passed with the conflict gone). After: 409 `UNRESOLVED_EVIDENCE_CONFLICTS`; the "new type since the snapshot" test still finalizes with 200.
- Real run: `flap: finalize [409,"UNRESOLVED_EVIDENCE_CONFLICTS", flags [UNVERIFIED_CLAIM, EVIDENCE_CONFLICT]]` (before: report with 0 findings, conflict gone).

## I5 Finalized workspace
- Change: `getAssessmentDetail` uses `getFrozenOpenFindings(snapshots) ?? live` and linked evidence from `evidence_snapshot_json` (fallback live when it is not an array) when the status is `finalized`; `is_expired` is judged on the finalization date. Response shape unchanged. The frozen evidence entries now also carry `uploaded_by` (additive).
- Before: `expected [] to have a length of 2 but got +0`. After: 2/2 pass (frozen findings, status "pending" kept after a later rejection, `is_expired` false against an old finalization date).
- Real run: `finalized audit: workspace findings vs report findings [2,2]` (was 0 vs 2).

## I6 Tracked in another audit
- Change: `listTrackedInEarlierAudits` takes other audits' items in any status, removes gaps this audit already has an item for, then keeps one item per gap (active first, then newest by `created_at`, then id). Page and PDF section text changed; status badges already show Remediated / Risk accepted.
- Before: `lists closed and accepted items of another audit` failed (`expected [] to deeply equal ['accepted_risk','remediated']`). After: 3/3 pass.
- Real run: `report2 after items closed in audit1 [own, tracked, gap] = [0,37,1]` (tracked stays 37, it fell to 1 before).

## I7 Retired asset in a draft
- Backend: on submit from draft, assets that are not active are dropped before the sync; ids and names go into the `ASSESSMENT_SUBMITTED` audit entry (`dropped_retired_assets`) and the response (`dropped_assets`). `submitAssessment` now returns `{ assessment, droppedAssets }`.
- Frontend: ScopingPanel starts from snapshot assets that are still active, only when the active list loaded (`activeAssetsLoaded`); otherwise it warns and disables Save instead of clearing the scope; retired assets are listed. The submit notice names dropped assets.
- Before: `expected 422 to be 200`. After: 3/3 (I7 and the I8 case) pass.
- Real run: `submit with retired asset [200,null]` (was 422 INVALID_ASSET_SELECTION).

## I8 discardDraft (only the logging part)
- Change: checks the returned `error` and logs `console.error("[Assetra] could not discard draft assessment", <assessment id>)`. No delete route (needs your decision, ruling R13).
- Before: `expected false to be true` (nothing logged). After: passes.

## I9 Drafts after a scan
- Change: `asset.service.ts` has `registerAssetScannedHook` / `notifyAssetScanned` (same pattern as the evidence hooks); a hook error is logged and never fails the scan. `scanAsset` and the attach route call it. `assessment.service.ts` registers the handler: for draft assessments that hold the asset it runs `refreshSnapshotScanRefs` (newest scan per asset) and `reevaluateControlsForAssessment`, which writes only computed fields (flags, effective maturity, inherent and residual scores), never the answer. Submitted and revision_required audits are untouched.
- Before: 2 failed (`expected null to be '<scan id>'`, for scan and for attach). After: 4/4 pass, including "does not fail the scan when the hook fails" and "submitted audit stays on its scan".
- Real run: `draft after scan: snapshot scan id set, findings 1` (was null and 0).

## I10 Own work
- Change: `verifyEvidence` returns 403 `SEPARATION_OF_DUTIES_VIOLATION` when `uploaded_by` is the actor; POA&M move to `remediated` returns the same when `owner_user_id` is the actor. A clean re-scan still closes an owned item (tested). Frontend: Verify and Reject are disabled with a reason on the evidence vault and the auditor page (the auditor page needed `uploaded_by` in linked evidence: added to the assessment evidence columns and the frozen snapshot); the sign-off button on `/poam` becomes a disabled button plus the reason.
- Before: 2 failed (`expected 200 to be 403`). After: 3/3 pass.
- Real run: `self verify [403, ...]`, `owner auditor signs off own item [403,null]`.

## I11 Scan limiter on re-verify
- Change: `scanRateLimiter` after `requireOrgRole()` on `POST /poam/:id/reverify`; swagger documents 429.
- Before: `expected [] to deeply equal [Array(1)]` (limiter never ran). After: runs for a member, not for an outsider.

## Minor 1, 2, 3, 4, 5
- 1: dashboard shows "Quick scan" when `asset_id` is null.
- 2: `/poam` re-scan shows the "item changed" text only for `INVALID_STATUS_TRANSITION`; other errors show the server message.
- 3: inconclusive notice and card show the server `message`.
- 4: `persistScanResult` deletes the scan row when its findings cannot be saved. Before: `expected [..] to have a length of +0 but got 1`; after: passes.
- 5: new `fetchLatestScanPerAsset` (one `limit 1` query per asset, 10 at a time) replaces the unbounded select in `listAssets` and in the snapshot builder. Test with 8 newer scans of another asset passes; I did not capture a separate failing run for this one.

## Docs
`backend/swagger.yaml` (rate limits, 403 SoD on evidence verify and POA&M patch, 422 SCAN_TARGET_MISMATCH, 429 on reverify, `scan` nullable, `dropped_assets`, frozen workspace, tracked description), `README.md` (rate limit paragraph), user manual (FAQ on inconclusive re-scans, submit and retired assets, own-work rules, tracked items).

## Existing tests changed (no assertion weakened)
- `tests/m4/reports-and-carryforward.test.ts`, tracked-items test: it asserted that a remediated item drops out of "tracked in another audit" (5 items). That is the behavior I6 removes; it now expects 6 and that the remediated item is still listed. Title adjusted.
- `tests/m4/scan-conclusive.test.ts`: the seeded scan in "resolves every old duplicate" gets `target_url`, because a scan of an unknown address can no longer resolve findings (I3). Five cases added.
- `tests/m2/assets-domains-scanner.test.ts`: the fake store had no `.range()`; added (production code pages with it).
- `tests/m3/assessments-workflow.test.ts`: the fake store had no `.limit()`; added (the per-asset latest-scan query uses it).

## Final commands
| Command | Exit |
|---|---|
| backend `npx vitest run` (16 files, 354 tests) | 0 |
| backend `npm run lint` | 0 |
| backend `npm run build` | 0 |
| frontend `npx tsc --noEmit` | 0 |
| frontend `npx eslint app/poam app/lib app/dashboard app/evidence app/assessments app/auditor app/user-manual/page.tsx` | 0 |
| frontend `npm run build` | 0 |
| PGlite harness (migrations 001-007 + seed, 9 tests incl. rate limits behind Next's proxy) | 0, no SQL errors |

## Concerns
- The general limiter trusts the token string without checking it, so a client sending random tokens gets a fresh 1000-request bucket each time and the 3000 per-address bucket is bypassable. This is inherent to the brief's design; the edge limit in the README is the cover. Counters are in memory per process.
- I9 runs inside the scan request (awaited), so a scan of an asset in many drafts takes a little longer. A hook can still write computed fields calculated from an answer read a moment earlier; the next evaluation corrects it, the answer itself is never overwritten.
- Not browser-tested (the UI changes were type-checked, linted and built only).
- No schema change was needed. Nothing contradicted U1-U8.
