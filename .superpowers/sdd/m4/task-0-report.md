# M4 Task 0 report - failed probes must not resolve findings

Status: DONE_WITH_CONCERNS (all work uncommitted)

## Failure signals found per analyzer
- TLS (`probeTls`): any connect error or timeout becomes `{available:false,error}`. Handshake ok => `available:true`. Weak-protocol needs a string `protocol`, untrusted-cert needs boolean `authorized`, expired/expiring need numeric `daysRemaining`; otherwise absence is ambiguous.
- HTTP (`fetchTarget` in runPassiveScan): any non-SSRF error becomes `observations.http = {error}`. I also treat a 5xx status as inconclusive (an outage/proxy error page lacks headers and would falsely clear banner/CORS/cookie findings). HSTS_* and COOKIE_MISSING_SECURE are only evaluated when the final URL is https, so they additionally require an https final URL.
- Redirect (`probeHttpRedirect`): error becomes `{finalUrl:null, error}`. Answered = no error and string `finalUrl`. INSECURE_REDIRECT_HOP reads hops from this probe, not the main fetch, so it uses the redirect signal (brief said "HTTP fetch succeeded"; the code says otherwise).
- DNS (`probeDnsHygiene`): previously every rejection (timeout, SERVFAIL, NXDOMAIN, NODATA) was swallowed to `null`, indistinguishable. Extended `DnsObservation` with `answered: {txt, dmarc, caa}`; a lookup is "answered" if it returned records or failed with ENODATA/ENOTFOUND. Timeouts, ESERVFAIL, ECONNREFUSED etc. are not answers. SPF needs `answered.txt`, DMARC_* `answered.dmarc`, CAA `answered.caa`, all with `resolved:true`. DNS_RESOLUTION_FAILED needs `resolved:true`. IP-literal targets (`{skipped:true}`) are inconclusive.
- Ports (`probeExposedPorts`): a closed, filtered, timed-out or host-down port all look the same (not in the list); no error signal exists. Conclusive only if profile is passive_plus_ports, `openPorts` was recorded, and the host answered (TLS handshake completed or usable HTTP response) in the same scan.

## Changes
- New `backend/src/modules/scanner/conclusive.ts`: pure `isScanConclusiveForFinding(findingType, observations, profile)`. Table of checks per type; unknown types => false.
- `scanner/analyzers/dns.analyzer.ts`: `answered` flags (above).
- `assets/asset.service.ts` `scanAsset`: resolve an open finding only if absent from the new scan AND conclusive (replaces the passive_only/CTRL-NET-EXPOSURE special case). `diff.resolvedFindings` is filtered by the same predicate before persisting and returning.
- `assessments/assessment.service.ts`:
  - Req 3: `loadAssetScanContextsFromSnapshots` used to read open findings only of the snapshot's `latest_scan_id`, so an outage scan (new latest scan with no old findings) dropped the still-open findings and hid EVIDENCE_CONFLICT. It now reads open findings by asset (org-filtered), keeps only those from scans no newer than the snapshot's scan, and per finding type keeps only the rows from the newest scan (re-detected findings leave stale open duplicates from older scans). Smallest change: one query + a small per-snapshot filter; returned shape unchanged.
  - Req 4: `reevaluateControlAssessmentsById` now calls `recordEditor` before re-evaluating.
- Tests: new `backend/tests/m4/scan-conclusive.test.ts` (per-key table over every FINDING_CONTROL_MAP key: healthy true, outage false, empty obs false, profile gating; edge cases for 5xx, non-https final URL, DNS answered, port reachability, unknown type; DNS probe answered flags; HTTP-route tests using the real `runPassiveScan` with injected deps: outage keeps TLS_EXPIRED and EXPOSED_DB_PORT open and out of `diff.resolvedFindings` (returned and stored), healthy re-scan resolves them, outage then healthy resolves, and EVIDENCE_CONFLICT survives outage re-scan plus resubmit).
- `tests/m2/assets-domains-scanner.test.ts`: mocked scan observations now include a successful `http` observation, since resolution now requires a conclusive probe (previously `{}`).

## Test evidence
- Red 1: before implementation the m4 file failed to load (`Cannot find module '../../src/modules/scanner/conclusive'`).
- Red 2 (req 3): with the loader temporarily limited to the snapshot's own scan, only `keeps an EVIDENCE_CONFLICT alive across an outage re-scan and resubmit` failed (`expected [] to include 'EVIDENCE_CONFLICT'`); restored afterwards.
- Red 3: after the scanAsset change, two m2 tests failed until their fixtures got an `http` observation (expected behavior change).
- Green: `npx vitest run` 11 files, 236/236 pass; `npm run lint` and `npm run build` exit 0. Frontend untouched.

## Concerns
- Req 4 has no dedicated test: the only trigger is the evidence-delete hook, and forcing `reevaluateControlsForAssessment` to throw through HTTP needs invasive mocking. The change is a 3-line reorder.
- `diff.resolvedFindings` compares only against the immediately previous scan's findings. After exposed -> outage -> healthy, the healthy diff lists TLS_UNAVAILABLE as resolved, not TLS_EXPIRED (DB status is correctly resolved). Not in scope; Task 1 should rely on finding status, not the diff.
- Conservative choices that may leave findings open longer: 5xx responses, NO_HTTPS_REDIRECT when port 80 is closed (redirect probe errors), DNS partial failures. Also DNS timeouts still emit SPF_MISSING/DMARC_MISSING/CAA_MISSING as new findings (existing behavior, false positive not false all-clear).
- Old scans without `answered` in stored observations are never conclusive for DNS record findings; only affects new scans anyway.

## Fix round 1

### I1 - row caps and long id lists
- New `backend/src/db/paginate.ts`: `selectAllPages` walks `.range()` windows of 1000 until a short page.
- `loadAssetScanContextsFromSnapshots`: open findings and scans are now loaded filtered by `organization_id` + `asset_id` (never by a list of scan ids), paged, ordered by `id`. The only id list left is the snapshots' own latest scan ids (one per asset) to read `scan_profile` and `observations_json`.
- `scanAsset` resolution is now one update filtered on organization_id, asset_id, status = open, scan_id != new scan, finding_type in (FINDING_CONTROL_MAP types absent from this scan AND conclusive). No select, no id list. Finding types outside the map are never auto-resolved.
- Fake stores: m4 store caps un-ranged selects at 5 rows (mimics PostgREST max-rows) and supports `range` and `neq`; m2 store gained `neq`; m3 store gained `range`.
- Tests: `still raises EVIDENCE_CONFLICT when the critical finding lies beyond the first page of rows` and `resolves every old duplicate on a clean re-scan, past the first page of rows`.

### I2 - an unchecked control cannot be a passing scan
- `conclusive.ts` `checkedControlCodes(observations, profile)`: ENC-TRANSIT = TLS handshake completed; WEB-HARDENING = usable (non-error, non-5xx) HTTP response; DOMAIN-DNS = dns.resolved and txt, dmarc, caa all answered (old scans without `answered` => not checked); NET-EXPOSURE = the port-scan reachability rule. Port 80 closed does not remove ENC-TRANSIT.
- `AssetScanContext.checkedControlCodes: string[]` (required); loader fills it from the snapshot's latest scan; `isPassingLinkedScan` requires every matching asset to include the control code. rules.engine.ts remains I/O free.
- Engine tests: `makeAsset` defaults to `["PR.DS-02"]`, the CAA_MISSING case sets `["CAA_MISSING"]`, no assertion weakened; new case for an unchecked control. m4 tests: outage, passive_only vs NET-EXPOSURE, healthy, closed port 80, DNS partial/legacy, 5xx; plus the route test `does not let an outage scan count as a passing scan for an unproven control` (healthy scan: no UNVERIFIED_CLAIM; outage scan then submit: UNVERIFIED_CLAIM).

### Output
- Red (before the fix, new tests only): 10 failed, 88 passed. Failures: engine unchecked-control case (`expected true to be false`), 6x `checkedControlCodes is not a function`, outage route test (`expected [] to include 'UNVERIFIED_CLAIM'`), page-1 conflict test (`expected [] to include 'EVIDENCE_CONFLICT'`), duplicates test (`expected false to be true`).
- Green: `npx vitest run` 11 files, 246/246 pass; `npm run lint` and `npm run build` exit 0.

### Concern
- Any control whose code is not a scanner control (e.g. CTRL-ASSET-INV, CTRL-IAM-MFA, applicable to web_app) can no longer be satisfied by a passing linked scan, since no scan checks it. This follows the brief literally; those controls now need evidence for claims of 3 or more. Flag if a mapping from such controls to scanner controls is wanted.
- The loader now pages through all scans of each snapshot asset (id, asset_id, score, scanned_at only) to get timestamps for finding rows; cost grows with scan history.
