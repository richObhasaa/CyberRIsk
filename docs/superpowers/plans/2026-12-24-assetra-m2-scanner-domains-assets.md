# Assetra M2 — Hardened Passive Scanner, Domain Verification & Org Asset Registry Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the SSRF-hardened, DNS-pinned passive web/protocol scanner (fixing the `TLSv1` bug and expanding DNS/Header/Cookie/Redirect/Port checks), gate TCP port probing behind DNS TXT domain ownership verification, and ship the persistent Org Asset Registry (`/assets`) plus upgraded `/check-url` quick-scan with "Save as Org Asset".

**Architecture:** Isolated `backend/src/modules/scanner/` with mandatory `ssrfGuard` IP validation + IP pinning + manual redirect hops; pure `backend/src/engine/scan.diff.ts` for scan-over-scan regression/resolution tracking; `backend/src/modules/assets/` computing CIA peak-biased impact scores; and Next.js `/assets` + `/check-url` workspaces.

**Tech Stack:** Node 20+ (`dns/promises`, `tls`, `https`, `http`, `net`), TypeScript 5, Express 4, Zod, Supabase Postgres, Vitest + Supertest, Next.js 16.

**Spec:**
- [2026-12-23-assetra-audit-platform-design.md](../specs/2026-12-23-assetra-audit-platform-design.md)
- [2026-12-23-assetra-core-features-detail.md](../specs/2026-12-23-assetra-core-features-detail.md) *(Features 2 & 3)*

## Global Constraints
- **Requires M1 Complete:** Uses `requireAuth`, `requireOrgRole`, `validate`, `scanRateLimiter`, `writeAuditLog`, `organization_domains`, `organization_assets`, `asset_scans`, `asset_scan_findings`, and `controls` from M1.
- **SSRF Zero-Bypass:** Every outbound HTTP/HTTPS/TLS/TCP connection must pass `ssrfGuard.resolveAndValidate()` and pin the resolved IP (defeating DNS rebinding). Never use Axios automatic redirects.
- **Port-Scan Gate:** `/api/v1/scanner/quick-scan` is **strictly `passive_only`** (zero port probes). Asset scans run `passive_plus_ports` **only** when the asset's hostname matches a verified apex/parent domain in `organization_domains` (`verified_at IS NOT NULL`).
- **LLM-Optional:** Scanner outputs deterministic scores, findings, remediation hints, and scan diffs with zero DeepSeek dependency.
- **No Auto-Commit / No Auto-Docker.**

## Review Focus
1. **SSRF via IPv4-mapped IPv6 & redirect to metadata IP:** Passing `http://[::ffff:169.254.169.254]/`, `http://127.0.0.1/`, or a public URL that `302`-redirects to `http://169.254.169.254/latest/meta-data/` must be rejected with `400 SSRF_BLOCKED` before any socket connects to the private IP. *(Tested in Task 1)*
2. **Modern TLS 1.2 / TLS 1.3 false-positive regression:** Scanning a site negotiating `TLSv1.2` or `TLSv1.3` with a valid cert must produce **zero** `TLS_WEAK_PROTOCOL` findings (regression test for the legacy `.includes("TLSv1")` bug). *(Tested in Task 2)*
3. **HTTPS-input missing HTTP redirect detection:** Passing `https://example.com` must still explicitly probe `http://example.com`; if `http://` serves `200` without redirecting to `https://`, `NO_HTTPS_REDIRECT` (`High`) must be emitted. *(Tested in Task 2)*
4. **Unverified domain port-scan refusal:** Triggering `POST /api/v1/orgs/:orgId/assets/:assetId/scan` on an asset whose domain is NOT verified in `organization_domains` must succeed with `scan_profile: "passive_only"` and **zero** TCP port probe calls (never leaking port scan results on unverified domains). *(Tested in Task 3)*
5. **Retired asset edit/scan lock:** Attempting to scan or edit a `retired` asset must return `409 ASSET_RETIRED`, while historical scans on that asset remain readable. *(Tested in Task 3)*

---

## File Structure

- **Backend Scanner & Diff Engine (Create):**
  - `backend/src/modules/scanner/ssrfGuard.ts`
  - `backend/src/modules/scanner/analyzers/tls.analyzer.ts`
  - `backend/src/modules/scanner/analyzers/redirect.analyzer.ts`
  - `backend/src/modules/scanner/analyzers/header.analyzer.ts`
  - `backend/src/modules/scanner/analyzers/dns.analyzer.ts`
  - `backend/src/modules/scanner/analyzers/port.analyzer.ts`
  - `backend/src/modules/scanner/controlMap.ts` (maps every `finding_type` → canonical `control_code` + remediation hint)
  - `backend/src/modules/scanner/scanner.service.ts`
  - `backend/src/modules/scanner/scanner.routes.ts`
  - `backend/src/engine/scan.diff.ts`
  - *(Delete legacy `backend/url/**` and `backend/src/routes/url.ts` once replaced)*
- **Backend Domains & Assets (Create):**
  - `backend/src/modules/organizations/domain.routes.ts` (mounted under `/api/v1/orgs/:orgId/domains`)
  - `backend/src/modules/assets/asset.schemas.ts`
  - `backend/src/modules/assets/asset.service.ts` (`calculateAssetImpact`, CRUD, retire, scan trigger)
  - `backend/src/modules/assets/asset.routes.ts`
- **Frontend Assets & Quick-Scan (Create / Modify):**
  - `frontend/app/assets/page.tsx` (Org Asset Registry + Domain Verification modal + one-click scan + scan diff viewer)
  - `frontend/app/check-url/page.tsx` & `frontend/app/check-url/result/page.tsx` (rebuilt against `/api/v1/scanner/quick-scan`, removes `localStorage` handoff & broken `/urltest` back link, adds "Save as Org Asset")

---

### Task 1: SSRF Guard (IP Blocklist, IP Pinning, Manual Redirects) & Scan Diff Engine

**Files:**
- Create: `backend/src/modules/scanner/ssrfGuard.ts`
- Create: `backend/src/engine/scan.diff.ts`
- Test: `backend/tests/m2/ssrf-and-diff.test.ts`

**Interfaces:**
- Produces:
  - `isBlockedIp(ip: string): boolean` — checks IPv4 CIDRs (`0.0.0.0/8`, `10.0.0.0/8`, `100.64.0.0/10`, `127.0.0.0/8`, `169.254.0.0/16`, `172.16.0.0/12`, `192.168.0.0/16`, `224.0.0.0/4`, `240.0.0.0/4`) and IPv6 (`::1`, `::`, `fc00::/7`, `fe80::/10`, `ff00::/8`, plus unwrapping `::ffff:0:0/96` IPv4-mapped addresses).
  - `resolveAndValidateUrl(rawUrl: string, dnsLookupFn?): Promise<{ url: URL; hostname: string; pinnedIp: string; family: 4 | 6 }>` — enforces `http:`/`https:`, rejects embedded credentials, resolves all A/AAAA records, fails closed (`AppError(400, "SSRF_BLOCKED", ...)`) if any resolved IP is blocked.
  - `pinnedFetch(rawUrl: string, opts?: { maxHops?: number; timeoutMs?: number; dnsLookupFn? }): Promise<{ finalUrl: string; statusCode: number; headers: Record<string, string | string[] | undefined>; hops: string[]; pinnedIp: string }>` — uses Node `http`/`https` with custom `lookup` pinning validated IP and manually follows up to 5 redirect hops, re-validating every `Location` URL.
  - `computeScanDiff(current: { score: number; findings: NormalizedFinding[] }, previous: { id: string; score: number; findings: NormalizedFinding[] } | null): ScanDiffResult` — computes `{ diffFromScanId, scoreDelta, newFindings, resolvedFindings, unchangedCount }`.

- [ ] **Step 1:** Implement `ssrfGuard.ts` with CIDR bitmask checks (IPv4 + IPv6 + IPv4-mapped), `resolveAndValidateUrl`, and `pinnedFetch` (max 5 redirect hops, 5s timeout per hop).
- [ ] **Step 2:** Implement pure `backend/src/engine/scan.diff.ts`.
- [ ] **Step 3:** Write `backend/tests/m2/ssrf-and-diff.test.ts` asserting:
  - **Review Focus #1:** `127.0.0.1`, `10.0.0.5`, `169.254.169.254`, `::1`, `fe80::1`, and `::ffff:169.254.169.254` all fail with `SSRF_BLOCKED`; `file:///etc/passwd` and `https://user:pass@example.com` are rejected; a mocked `302` redirect to `http://169.254.169.254/latest/meta-data/` aborts with `SSRF_BLOCKED`.
  - `computeScanDiff` identifies newly introduced `EXPOSED_DB_PORT` as `newFindings`, disappeared `NO_HTTPS_REDIRECT` as `resolvedFindings`, and calculates `scoreDelta`.
- [ ] **Step 4:** Run `cd backend; npx vitest run tests/m2/ssrf-and-diff.test.ts` — Expected: PASS.

---

### Task 2: Deterministic Passive Analyzers & Canonical Control Mapping

**Files:**
- Create: `backend/src/modules/scanner/controlMap.ts`
- Create: `backend/src/modules/scanner/analyzers/tls.analyzer.ts`
- Create: `backend/src/modules/scanner/analyzers/redirect.analyzer.ts`
- Create: `backend/src/modules/scanner/analyzers/header.analyzer.ts`
- Create: `backend/src/modules/scanner/analyzers/dns.analyzer.ts`
- Create: `backend/src/modules/scanner/analyzers/port.analyzer.ts`
- Create: `backend/src/modules/scanner/scanner.service.ts`
- Delete: `backend/url/**`, `backend/src/routes/url.ts`
- Test: `backend/tests/m2/analyzers.test.ts`

**Interfaces:**
- Consumes: `resolveAndValidateUrl`, `pinnedFetch`, `computeScanDiff`
- Produces:
  - `NormalizedFinding`: `{ findingType: string; controlCode: "CTRL-ENC-TRANSIT" | "CTRL-WEB-HARDENING" | "CTRL-DOMAIN-DNS" | "CTRL-NET-EXPOSURE"; severity: "low" | "medium" | "high" | "critical"; title: string; description: string; remediationHint: string; evidenceDetail: Record<string, unknown> }`
  - `runPassiveScan(input: { targetUrl: string; profile: "passive_only" | "passive_plus_ports" }): Promise<ScanExecutionResult>` — enforces 15s total scan budget, runs DNS + TLS + Forced HTTP Redirect + Header/Cookie analyzers (and TCP port probe on `[21, 22, 23, 3306, 5432, 6379, 27017, 3389]` ONLY when `profile === "passive_plus_ports"`), computes `score = max(0, 100 - sum(weights))` (`critical=30, high=20, medium=10, low=5`).

- [ ] **Step 1:** Implement `controlMap.ts` mapping every finding from Feature 3.3 of the detail spec to its canonical control code and actionable remediation hint.
- [ ] **Step 2:** Implement the 5 analyzers with pure evaluate functions separated from network probes (so unit tests run deterministically with zero external network flakiness):
  - `tls.analyzer.ts`: exact allowlist `new Set(["TLSv1.2", "TLSv1.3"])`; checks `authorized`, `valid_to < now` (`TLS_EXPIRED` Critical), `valid_to < now + 30d` (`TLS_EXPIRING_SOON` Medium).
  - `redirect.analyzer.ts`: always probes `http://<hostname>` even when input starts with `https://`; flags `NO_HTTPS_REDIRECT` (High) if final URL stays `http://`.
  - `header.analyzer.ts`: CSP directive parser (`default-src`/`script-src` `*` or `unsafe-inline`/`unsafe-eval`), HSTS (`max-age < 31536000`), `X-Content-Type-Options`, `X-Frame-Options` / `frame-ancestors`, `Referrer-Policy`, `Permissions-Policy`, `Set-Cookie` (`Secure`, `HttpOnly`, `SameSite`), `Server`/`X-Powered-By`, and `CORS_WILDCARD_CREDENTIALS`.
  - `dns.analyzer.ts`: `TXT` SPF (`v=spf1`), `_dmarc.<apex>` (`DMARC_MISSING` / `DMARC_POLICY_NONE`), `CAA`, `DNSSEC`.
  - `port.analyzer.ts`: 2s TCP connect against `pinnedIp` for `[21, 22, 23, 3306, 5432, 6379, 27017, 3389]`.
- [ ] **Step 3:** Implement `scanner.service.ts` orchestrating the analyzers under a 15s timeout budget and remove legacy `backend/url/**` + `backend/src/routes/url.ts`.
- [ ] **Step 4:** Write `backend/tests/m2/analyzers.test.ts` asserting:
  - **Review Focus #2:** `evaluateTls({ protocol: "TLSv1.3", authorized: true, daysRemaining: 120 })` and `TLSv1.2` return `[]`; `TLSv1` returns `TLS_WEAK_PROTOCOL` (`critical`); `daysRemaining: 12` returns `TLS_EXPIRING_SOON` (`medium`).
  - **Review Focus #3:** `evaluateRedirect` given input `https://example.com` where the explicit `http://example.com` probe stayed on `http://` emits `NO_HTTPS_REDIRECT` (`high`).
  - `evaluateHeaders` catches `COOKIE_MISSING_SECURE`, `CORS_WILDCARD_CREDENTIALS`, and CSP `script-src 'unsafe-inline'` without false positives on valid headers.
  - `runPassiveScan` with `profile: "passive_only"` never invokes the port scanner.
- [ ] **Step 5:** Run `cd backend; npx vitest run tests/m2/analyzers.test.ts` — Expected: PASS.

---

### Task 3: Domain Ownership Verification, Persistent Org Asset Registry & Scan Persistence API

**Files:**
- Create: `backend/src/modules/organizations/domain.routes.ts`
- Create: `backend/src/modules/assets/asset.schemas.ts`
- Create: `backend/src/modules/assets/asset.service.ts`
- Create: `backend/src/modules/assets/asset.routes.ts`
- Create: `backend/src/modules/scanner/scanner.routes.ts`
- Modify: `backend/src/index.ts` (mount `/api/v1/orgs/:orgId/domains`, `/api/v1/orgs/:orgId/assets`, `/api/v1/scanner`)
- Test: `backend/tests/m2/assets-domains-scanner.test.ts`

**Interfaces:**
- Consumes: `requireAuth`, `requireOrgRole`, `scanRateLimiter`, `writeAuditLog`, `runPassiveScan`, `computeScanDiff`
- Produces:
  - `calculateAssetImpact(c: CiaLevel, i: CiaLevel, a: CiaLevel): { ciaImpactScore: number; isHighCIA: boolean }` — exact `peak * 0.6 + avg * 0.4` formula from Feature 2.2 (`(high,high,high) -> 5.00`, `(high,low,low) -> 3.93`, `(low,low,low) -> 1.00`).
  - Domain endpoints: `GET /api/v1/orgs/:orgId/domains`, `POST /api/v1/orgs/:orgId/domains` (generates `assetra-verify=<32hex>`), `POST /api/v1/orgs/:orgId/domains/:domainId/verify` (queries `dns.resolveTxt(domain)` for token, sets `verified_at`).
  - Asset endpoints: `GET /api/v1/orgs/:orgId/assets` (filter `?status=active|retired`), `POST /api/v1/orgs/:orgId/assets`, `PATCH /api/v1/orgs/:orgId/assets/:assetId`, `POST /api/v1/orgs/:orgId/assets/:assetId/retire`, `POST /api/v1/orgs/:orgId/assets/:assetId/scan`.
  - Quick-scan endpoints: `POST /api/v1/scanner/quick-scan` (authenticated, `passive_only`, persists `asset_scans` with `asset_id = null`), `POST /api/v1/scanner/scans/:scanId/attach-asset` (`org_admin`/`security_lead`, creates/links org asset).

- [ ] **Step 1:** Implement `domain.routes.ts` (`org_admin`, `security_lead` for create/verify; any member for list).
- [ ] **Step 2:** Implement `asset.schemas.ts`, `asset.service.ts`, and `asset.routes.ts`. On asset scan: check `organization_domains` for exact or parent apex domain match with `verified_at IS NOT NULL` to choose `passive_plus_ports` vs `passive_only`; persist `asset_scans` + `asset_scan_findings` + `diff_json` against prior scan; mark previously open findings absent in current scan as `status = 'resolved'`.
- [ ] **Step 3:** Implement `scanner.routes.ts` and wire all new routers in `backend/src/index.ts`.
- [ ] **Step 4:** Write `backend/tests/m2/assets-domains-scanner.test.ts` asserting:
  - `calculateAssetImpact` matches exact spec examples (`5.00`, `3.93`, `2.73`, `1.00`) and `isHighCIA`.
  - **Review Focus #4:** Asset scan on unverified domain executes `passive_only` and does not run port probes; after DNS TXT verification succeeds, subsequent scan runs `passive_plus_ports`.
  - **Review Focus #5:** `PATCH` or `POST /scan` on a `retired` asset returns `409 ASSET_RETIRED`.
  - `POST /api/v1/scanner/quick-scan` requires auth (`401` unauthenticated) and always uses `passive_only`.
- [ ] **Step 5:** Run `cd backend; npx vitest run tests/m2/; npm run lint` — Expected: all M2 tests PASS, 0 TS errors.

---

### Task 4: Frontend Org Asset Registry (`/assets`), Domain Verification & Upgraded `/check-url`

**Files:**
- Create: `frontend/app/assets/page.tsx`
- Create: `frontend/app/assets/components/DomainVerifyModal.tsx`
- Create: `frontend/app/assets/components/ScanResultDrawer.tsx`
- Modify: `frontend/app/check-url/page.tsx`
- Modify: `frontend/app/check-url/result/page.tsx`
- Modify: `frontend/app/check-url/result/resultUi.tsx`

**Interfaces:**
- Consumes: `apiFetch` & `useOrg` from M1; `/api/v1/orgs/:orgId/assets`, `/api/v1/orgs/:orgId/domains`, `/api/v1/scanner/quick-scan`
- Produces:
  - `/assets`: filterable table of org assets (`active`/`retired`), CIA badges + computed impact score, domain verification badge, inline "Run Scan" button with live scan-diff badges (`+N new`, `-N resolved`), "Retire" action (`org_admin`/`security_lead`), and slide-out `ScanResultDrawer`.
  - `/check-url`: authenticated passive quick-scan navigating to `/check-url/result?scanId=<uuid>` (fetches persisted scan from backend—zero `localStorage["auditResult"]`), fixes broken `/urltest` Back link to `/check-url`, and displays **"Save as Org Asset"** action for `org_admin`/`security_lead`.

- [ ] **Step 1:** Build `/assets` page + `DomainVerifyModal` (shows DNS TXT record instructions `assetra-verify=<token>` and "Verify Now" button) + `ScanResultDrawer` (score, findings grouped by canonical control & severity, remediation hints, diff vs. prior scan).
- [ ] **Step 2:** Rebuild `/check-url` and `/check-url/result` to call `/api/v1/scanner/quick-scan`, display clear "Passive-Only Scan (Verify domain in Assets to enable port exposure checks)" notice, wire "Save as Org Asset", and remove `localStorage["auditResult"]`.
- [ ] **Step 3:** Run `cd frontend; npm run build` — Expected: `✓ Compiled successfully`, 0 TS/ESLint errors.
