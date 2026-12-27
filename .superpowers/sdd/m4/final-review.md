# M4 final review

**Verdict: Fix first.** No Critical findings. 11 Important (4 introduced by M4: I2, I5, I6, I11; 3 partly: I3, I8, I10; 4 already there: I1, I4, I7, I9), 8 Minor.

## How this was checked
- Read the backend modules, the new and changed frontend pages, migrations 001-007, the spec sections and the ledger.
- Re-ran the backend suite (314/314) and `tsc` on both packages (0 errors).
- Ran the real Express app against real Postgres (PGlite, in the scratchpad) with migrations 001-007 and the seed applied. A small adapter copied PostgREST's behaviour: 1000-row cap, numerics as JSON numbers, offset timestamps, `.single`/`.maybeSingle` errors. The scanner was stubbed. Findings marked **[reproduced]** were observed there.
- Not done: no browser test, no run against hosted Supabase or PostgREST itself, no live scan.

## Important

### I1. All users share one rate limit, so ten bad logins lock everyone out [reproduced with Next's own proxy function]
- **Where:** `backend/src/middleware/rateLimit.ts:29-45`, `backend/src/index.ts:51`, `frontend/next.config.ts`. Already there (M1).
- **Trigger:** the browser reaches the API only through the Next.js rewrite. Next's `proxyRequest` adds no `X-Forwarded-For`, so `req.ip` is always the Next server. In the test, five clients with different addresses shared one counter.
- **Effect:**
  - 10 sign-in, register or refresh calls per 15 minutes for the whole platform. Anyone can block login for all users with ten wrong passwords, and a failed refresh sends signed-in users to `/auth`.
  - 300 API calls per 15 minutes for everybody. One audit has 36 controls that autosave, so a small team reaches this in normal work.
  - 10 scans per minute across all organizations. The spec (3.2.6) says per organization.
  - `audit_logs.ip_address` always holds the proxy address.
- **Smallest fix:** do not rely on the IP address. `trust proxy` alone does not help, because Next sends no header and passes on one the client forged. Key the scan limiter by organization (it already runs after `requireAuth`), login by lower-cased email, refresh by a hash of the refresh cookie, and the general limiter by a hash of the access token with the IP as fallback.

### I2. A block page (403, 429) counts as a real check and closes items [reproduced]
- **Where:** `backend/src/modules/scanner/conclusive.ts:20`. Introduced by M4 (Task 0). Only 5xx is treated as "did not answer".
- **Trigger:** a high `COOKIE_MISSING_SECURE` item is open. Re-scan & verify runs, and the site's firewall answers 403 without cookies.
- **Effect:** the API returned `verified: true` and the item became `remediated`. The user reads "The finding is no longer detected". `CORS_WILDCARD_CREDENTIALS` is exposed in the same way, and `CTRL-WEB-HARDENING` counts as checked.
- **Smallest fix:** in `httpResponse`, also return null for 403, 408 and 429. Leave 401 and 404 usable, because many API roots answer that way.

### I3. A scan of a different host is accepted as proof [reproduced, three ways]
- **Where:** `backend/src/modules/poam/poam.service.ts:739-798` (M4), `backend/src/modules/assessments/assessment.service.ts:926-942` (the scan's host is never compared), `backend/src/modules/scanner/scanner.routes.ts:189-243` (M2).
- **Triggers:**
  1. Edit the asset's URL to another site, then press Re-scan & verify. The old finding closes as `remediated`.
  2. Edit the asset's URL and do not scan. The old site's clean scan still counts: `CTRL-WEB-HARDENING` claimed at 5 with no evidence gave effective 5 and no flags for a host that was never scanned. This also happens by accident.
  3. Quick-scan any clean site and attach it with `existing_asset_id`. It becomes the asset's latest scan. This is API only; the UI does not send that field.
- **Smallest fix:** one helper that compares hostnames.
  - Re-verify: if the current scan's `target_url` host differs from the host of the finding's original scan, return inconclusive.
  - Snapshot loader: set `checkedControlCodes` to `[]` when the scan's host differs from the snapshot's URL host.
  - Attach: return 422 when the hosts differ.
- This is the ledger's deferred minor "changing an asset's URL can close findings". It should not stay deferred.

### I4. A finding that comes back during review is missing from the final report [reproduced]
- **Where:** `backend/src/modules/assessments/assessment.service.ts:887-903`. The gap was already there; M4 rewrote this function.
- **Trigger:** submit with an open high finding, run a clean re-scan, then another scan that finds it again, then finalize.
- **Effect:** the original row is `resolved`, and the new row is ignored because it is newer than the snapshot's scan. The report showed 0 findings, `EVIDENCE_CONFLICT` was gone, and no finding item can be created, while the newest scan still shows the problem. With I2, one block page is enough to cause this.
- **Smallest fix:** in the loader, also accept open findings from later scans when the snapshot's own scan contained the same finding type. Finding types that are new since submission stay out, as designed.

### I5. The workspace of a finalized audit disagrees with its report [reproduced]
- **Where:** `backend/src/modules/assessments/assessment.service.ts:1788-1827`. Introduced by M4, which freezes findings but does not read the frozen copy here.
- **Trigger:** finalize an audit with findings, fix them through a re-scan, then open the audit's workspace and its report.
- **Effect:** the workspace showed 0 findings and the report showed 2. A control with a frozen conflict shows the "Open Scan Findings Contradict Claimed Maturity" banner above an empty list. Linked evidence status is also live, so rejecting a file later changes what a closed audit shows.
- **Smallest fix:** when the status is `finalized`, use `getFrozenOpenFindings(snapshots) ?? openFindings`, and take linked evidence from `evidence_snapshot_json`.

### I6. A report loses its remediation record when another audit's item closes [reproduced]
- **Where:** `backend/src/modules/poam/poam.service.ts:453-455`. Introduced by M4.
- **Trigger:** audit 1 creates 37 items. Audit 2 has the same gaps, so it creates none and lists 37 under "Tracked in another audit". Then 36 of the audit 1 items are closed.
- **Effect:** audit 2's report and PDF dropped to 1 tracked item and 0 of its own. The gaps are still printed, with nothing saying they were accepted or fixed. Once all are closed, both sections read as if nobody handled them.
- **Smallest fix:** drop the active-only filter here, and leave out keys that already have an item in this audit. That keeps U1 correct. Change the section text, which now says "active remediation items".

### I7. Retiring an in-scope asset makes a draft impossible to submit [reproduced]
- **Where:** `backend/src/modules/assessments/assessment.service.ts:2414-2418` with `:682-690`, and `frontend/app/assessments/[id]/components/ScopingPanel.tsx:91-102, 139-142`. Already there (M3).
- **Trigger:** create a draft, retire one of its assets, submit.
- **Effect:** 422 `INVALID_ASSET_SELECTION` with a raw id. Save Scoping fails the same way, because the panel sends the retired id but lists only active assets, so it cannot be unticked. Retiring cannot be undone, the draft cannot be deleted, and the period is blocked by `PERIOD_OVERLAP`. No screen offers a way out.
- **Smallest fix:** on submit, keep only assets that are still active, and record the dropped ones in the audit log. In the panel, start the selection from snapshot ids that are still in `activeAssets`, but only when that list loaded; on failure it falls back to an empty list and would clear the scope.

### I8. A draft cannot be deleted or re-dated [reproduced]
- **Where:** `backend/src/modules/assessments/assessment.routes.ts` (no such route), `assessment.service.ts:1438-1449`. The missing route was already there; the silent cleanup failure is M4.
- **Trigger:** create an audit with the wrong dates. The form defaults to today plus 90 days, so this is easy.
- **Effect:** the right period answers 409 `PERIOD_OVERLAP` until the wrong audit is completed and finalized. The same happens if the database fails during creation and the cleanup fails too. Supabase returns errors instead of throwing, so `discardDraft` never notices, and a draft without controls cannot be submitted from the UI.
- **Smallest fix:** `DELETE /assessments/:id` for org_admin and security_lead, drafts only, with an audit entry and a button. Check `error` in `discardDraft` and log it. This adds a feature, so ask the user; it does not have to block the commit.

### I9. Scanning during a draft changes nothing, but the screen says it did [reproduced]
- **Where:** `ScopingPanel.tsx:184-190`, `backend/src/modules/assets/asset.service.ts:489-637`. Already there (M3). Spec 3.1 requires drafts to be recomputed after a scan.
- **Trigger:** open a draft whose asset has no scan yet and press "Scan All Web Assets".
- **Effect:** the message says "Telemetry refreshed", but `latest_scan_id` stays null and no findings or flags appear. They are applied only on Save Scoping or Submit, so the team meets its conflicts after the audit is with the auditor.
- **Smallest fix:** after a scan, update `latest_scan_id` and re-evaluate the drafts that contain the asset. A smaller option is for the panel to PATCH the current `asset_ids` after scanning when the user may edit; that misses scans started from `/assets` or by contributors.

### I10. A person can sign off their own work [reproduced, two ways]
- **Evidence:** `backend/src/modules/evidence/evidence.service.ts:299`. Already there (M3). A contributor uploads a file, an admin later makes them auditor, and they verify that file and finalize the audit that uses it. Uploading is not recorded in `assessment_editors`, so nothing stops it.
- **POA&M:** `backend/src/modules/poam/poam.service.ts:592`. Introduced by M4. A lead assigns an item to an auditor (the owner list offers auditors), and that auditor signs off their own item.
- **Smallest fix:** return 403 `SEPARATION_OF_DUTIES_VIOLATION` when `uploaded_by === actorUserId` in `verifyEvidence`, and when `item.owner_user_id === actorUserId` on a move to `remediated`. Hide the sign-off button for the owner. A clean re-scan may still close the item.

### I11. Re-scan & verify skips the scan limit
- **Where:** `backend/src/modules/poam/poam.routes.ts:86-90`. Introduced by M4.
- **Effect:** the asset scan route allows 10 scans per minute. This route starts the same outbound scan, including port probes on verified domains, limited only by the 300-call general limit. Spec 3.2.6 caps scans.
- **Smallest fix:** add `scanRateLimiter` after `requireOrgRole()`, and document 429 for it in `swagger.yaml` if it is missing.

## Minor
1. `frontend/app/dashboard/page.tsx:369` (M4): every `/check-url` quick scan appears in Recent scans as "Asset no longer available". Show "Quick scan" when `asset_id` is null.
2. `frontend/app/poam/page.tsx:791` (M4): re-scanning an item whose asset is retired returns 409 `ASSET_RETIRED`, but the page says "This item changed while you were working". Use that text only for `INVALID_STATUS_TRANSITION`.
3. `frontend/app/poam/page.tsx:90, 328` (M4): inconclusive always reads "the site did not respond". That is wrong for 5xx pages, unverified domains and DNS timeouts, and for the new cases from I2 and I3. Show the server's `message`.
4. `backend/src/modules/assets/asset.service.ts:230` (already there): if saving findings fails after the scan row was saved, a scan without findings remains and can count as a passing scan. Delete the scan row on that error.
5. `backend/src/modules/assessments/assessment.service.ts:644` and `asset.service.ts:266` (already there): "latest scan per asset" reads at most 1000 rows. Beyond 1000 scans, an asset scanned long ago looks unscanned and its open findings drop out of the audit. Page the query or read one row per asset, as the dashboard does.
6. `assessment.service.ts:2976` (already there): if the audit-log write fails after the status change, finalize returns 500 although the audit is final, and the POA&M step is skipped. The report's retry button recovers the items.
7. `assessment.service.ts:2089` (already there): `assigned_to` accepts any UUID without a membership check. No data leaks, and the UI does not send it.
8. `evidence.service.ts:454-482` (already there): links are removed before the file is deleted. If the delete fails, the controls lose their evidence without being re-scored and without an editor entry. Record the editor and re-score even when the delete fails.

## Deferred minors in progress.md
| Item | Judgement |
|---|---|
| `NO_HTTPS_REDIRECT` fixed by closing port 80 cannot be confirmed by scan | Leave. It stays open rather than closing wrongly, and U2 gives a way out |
| Snapshot loader pages through all scans | Leave. Correct, only slower with a long history |
| Changing an asset's URL can close old findings | **Fix before commit.** See I3 |
| Unused packages (axios, mammoth, pdf-parse, tesseract.js) | Leave. Ask the user, no effect at runtime |
| PDF prints non-Latin scripts and emoji as "?" | Leave, but tell the user. Text is visibly lost for such names |
| Overdue tile opens `/poam` unfiltered; dates default to today | Leave. The overdue filter is one click away. The date default matters because of I8 |
| Task 4: re-verify outside `scanRateLimiter` | **Fix before commit.** See I11 |
| Task 4: domain verify outside `scanRateLimiter` | Leave. It is one DNS lookup, admin and lead only |
| Task 4: evidence verify has no SoD check | **Fix before commit.** See I10 |
| Task 4: phone width hides the top menu | Leave. Already there; the dashboard links to the main pages |
| Controller: rate limits behind the proxy | Confirmed. See I1; `trust proxy` alone is not enough |

## Areas checked and clean
- **Lifecycle:** create, scope, answer, submit, revision, resubmit, finalize, POA&M, report, carry forward, confirm, submit and finalize again all worked on real Postgres with no SQL error.
- **Schema:** the queries on those paths ran against the migrated tables without a column, foreign key or type error. Migration 007 can be run twice. The partial unique indexes match the dedupe rules.
- **Organization isolation:** every new or changed query filters by organization or uses ids already read inside it. `owner_user_id`, `asset_ids`, `carry_from_assessment_id` and `assessment_id` are checked against the caller's organization.
- **Roles:** the POA&M rules match U2 and U7; `accepted_risk` is org_admin only; `poamPermissions` in the UI matches the server.
- **Partial failure:** a failed finalize can be retried. POA&M items go in as one insert and a retry creates no duplicates. A re-verify that fails after its scan can be repeated.
- **Express:** no route shadows another. Query and params validation works on Express 4.22, and `requireOrgRole` runs before params are replaced.
- **Frontend and API:** the payloads and response fields of the new calls match the handlers.

## Suggested order
1. Before commit, introduced by M4: I2, I3, I5, I6, I10, I11.
2. Same pass, small and in the core flow: I4, I7, I9.
3. Before more than one person uses a deployment: I1.
4. Ask the user: I8.
