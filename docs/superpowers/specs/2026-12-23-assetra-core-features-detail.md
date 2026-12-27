# Assetra — Detailed Core Features, Flows & Deterministic Rules Specification

- **Date:** 2026-12-23
- **Parent Architecture Spec:** [2026-12-23-assetra-audit-platform-design.md](./2026-12-23-assetra-audit-platform-design.md)
- **Purpose:** Implementation-ready behavioral reference covering every core feature's end-to-end user flow, data transformations, deterministic verification rules, risk math, edge cases, and acceptance criteria.

---

## Feature 1: Multi-Org Tenancy, RBAC & Separation of Duties

### 1.1 End-to-End Flow
1. **Sign Up / Login:** Public self-registration & login via `/auth` (proxied same-site via Next.js `/api/v1/*` rewrites so `httpOnly`, `SameSite=Lax`, `Secure` [prod] cookies `assetra_access` & `assetra_refresh` work identically across dev and production).
2. **Organization Creation:** Authenticated user creates a new organization (`POST /api/v1/orgs`).
   - Backend generates a unique `slug`. If `name` already exists for another org, a **brand-new** org is created (with disambiguated slug)—it **never** joins an existing org.
   - Creator is inserted into `organization_members` with `role = 'org_admin'`.
3. **Member Invitation (Copyable Link — M1):**
   - `org_admin` creates an invite (`POST /api/v1/orgs/:orgId/invites`) with `{ email, role, audience_tag }`.
   - Backend stores `sha256(token)` with 7-day expiry (`expires_at`) and returns a **copyable invite URL** in the UI for the admin to share out-of-band (Slack/email). No third-party transactional email service is wired in M1.
   - Invited user signs in with the matching email and accepts (`POST /api/v1/invites/:token/accept`) → creates `organization_members` row (`UNIQUE(organization_id, user_id)` — strictly 1 role per org) and marks `accepted_at`.
4. **Org Context Switching:** Frontend stores active `orgId` in URL/state (never trusted without backend verification). Every org-scoped request passes `requireOrgRole(allowedRoles)` verifying `(req.user.id, req.params.orgId)` in `organization_members`.

### 1.2 Permission Matrix

| Action | `org_admin` | `security_lead` | `contributor` | `auditor` |
|---|:---:|:---:|:---:|:---:|
| Manage org settings, invites & roles | ✅ | ❌ | ❌ | ❌ |
| Register & DNS-verify org domains | ✅ | ✅ | ❌ | ❌ |
| Create / edit / retire org assets | ✅ | ✅ | ❌ | ❌ |
| Trigger passive scan on org assets | ✅ | ✅ | ✅ | ✅ |
| Upload evidence to Org Vault | ✅ | ✅ | ✅ | ❌ |
| Verify / reject evidence in Vault | ❌ | ❌ | ❌ | ✅ |
| Create assessment & configure scoping | ✅ | ✅ | ❌ | ❌ |
| Edit draft control answers & link evidence | ✅ | ✅ | ✅ *(assigned or matching audience)* | ❌ |
| Submit assessment for review | ✅ | ✅ | ❌ | ❌ |
| Review, override conflicts/caps, request revision, finalize | ❌ | ❌ | ❌ | ✅ *(strict SoD)* |
| Update POA&M owners & progress status | ✅ | ✅ | ✅ *(own assigned items)* | ❌ |
| Re-verify POA&M item (`remediated`) | ❌ | ❌ | ❌ | ✅ *(or clean auto re-scan)* |
| Formally accept POA&M risk (`accepted_risk`) *(Design Call)* | ✅ *(business risk owner, rationale required)* | ❌ | ❌ | ❌ *(view/comment only)* |
| View reports & export PDF | ✅ | ✅ | ✅ | ✅ |

### 1.3 Separation of Duties (SoD) Invariant *(Design Call: Full Historical Ledger)*
Every create, scoping change, asset-scope change, control answer edit, and submission inserts `(assessment_id, actor_user_id, first_action)` into `assessment_editors` (`ON CONFLICT DO NOTHING`). Before `POST /assessments/:id/review` or `POST /assessments/:id/finalize` executes:
```ts
const editorRow = await db.assessmentEditors.findUnique({
  where: { assessment_id: assessment.id, user_id: actor.id },
});

if (editorRow) {
  throw new ForbiddenError(
    "SEPARATION_OF_DUTIES_VIOLATION: Users who created, scoped, edited, or submitted an assessment cannot review or finalize it."
  );
}
```
*Why not just `last_edited_by`?* Checking `assessment_editors` guarantees a user who edited a control earlier cannot bypass SoD just because a teammate edited the same control afterward.
*Edge case (small teams / dev testing):* If an org has zero `auditor` members, `submit` still transitions to `submitted`, and the UI prompts `org_admin` to invite an independent `auditor` (via copyable invite link) to complete review & sign-off. There is **no self-approval bypass**.

---

## Feature 2: Persistent Org Asset Registry & Immutable Scope Snapshots

### 2.1 Asset Lifecycle
```text
[Create Asset] ──► active ──(edit CIA/URL/owner)──► active
                     │
               (retire action)
                     ▼
                  retired  (excluded from NEW audits, preserved in past snapshots)
```

### 2.2 CIA Triad → Deterministic Impact Score
Each asset captures independent `confidentiality`, `integrity`, and `availability` levels (`low` = 1, `medium` = 3, `high` = 5).

```ts
// Weighted peak-biased formula (prevents a single High confidentiality DB
// from being diluted to "Medium" by Low availability)
export function calculateAssetImpact(c: Level, i: Level, a: Level): number {
  const map = { low: 1, medium: 3, high: 5 };
  const scores = [map[c], map[i], map[a]];
  const peak = Math.max(...scores);
  const avg = scores.reduce((s, n) => s + n, 0) / 3;
  // 60% peak + 40% average, clamped to [1.0, 5.0]
  return Number((peak * 0.6 + avg * 0.4).toFixed(2));
}
// Examples:
// (High, High, High)   -> 5.00
// (High, Low, Low)     -> 5*0.6 + 2.33*0.4 = 3.93 (still treated as High-CIA asset because peak === 5)
// (Medium, Medium, Low)-> 3*0.6 + 2.33*0.4 = 2.73
// (Low, Low, Low)      -> 1.00
```
An asset is classified as **`isHighCIA = (c === 'high' || i === 'high' || a === 'high')`** for contradiction rules.

### 2.3 Assessment Scope Snapshot Rules
1. When an assessment is created (`draft`), the user checks which `active` org assets are in scope (defaults to all `active` `prod` assets).
2. While in `draft`, `assessment_asset_snapshots` stays synchronized with selected active assets and their latest `asset_scans`.
3. **On transition to `submitted`:** The backend freezes `snapshot_json` (name, type, url, env, C/I/A, `cia_impact_score`) and `latest_scan_id` for every in-scope asset.
4. **Result:** If someone retires an asset or lowers its CIA rating two months later, the historical Q1 audit report and scores remain 100% immutable and auditable.

---

## Feature 3: Hardened Agentless Passive Scanner (`modules/scanner`)

### 3.1 Dual Entry Flow & Domain Verification Gate
1. **Asset-Bound Scan:** User clicks **"Run Scan"** on any `web_app` or `api` asset inside `/assets` or inline inside `/assessments/:id` → `POST /api/v1/orgs/:orgId/assets/:assetId/scan` → saves `asset_scans` + `asset_scan_findings` linked to `asset_id` and automatically recomputes contradictions on any active `draft` assessment containing that asset.
   - **Port-Scan Authorization Gate:** Backend checks whether the asset's hostname matches a verified domain in `organization_domains` (`verified_at IS NOT NULL`, verified via DNS TXT record `assetra-verify=<token>`).
     - **Domain verified:** runs `scan_profile = 'passive_plus_ports'` (DNS + TLS + Headers/Cookies + Redirects + TCP Port Exposure).
     - **Domain unverified:** runs `scan_profile = 'passive_only'` (skips TCP port probing and returns an informational banner prompting `org_admin`/`security_lead` to verify domain ownership to enable port exposure checks).
2. **Standalone Quick-Scan (`/check-url`):** Authenticated user enters any public URL → `POST /api/v1/scanner/quick-scan` → **strictly `scan_profile = 'passive_only'` (never probes TCP ports on unverified third-party hosts)** → stores `asset_scans` (`asset_id = null`), displays full passive breakdown, and offers a one-click **"Save as Org Asset"** button (`POST /api/v1/scanner/scans/:scanId/attach-asset`).

### 3.2 SSRF & Network Safety Pipeline (Mandatory Before Any Socket Opens)
Every outbound scan request passes through `ssrfGuard.resolveAndValidate(rawUrl)`:
1. Parse with `new URL(rawUrl)`; allow **only** `http:` or `https:` schemes; reject embedded credentials (`user:pass@host`) and non-standard control characters.
2. Resolve **all** `A` (IPv4) and `AAAA` (IPv6) records via `dns.lookup(hostname, { all: true })`.
3. Reject if **any** returned IP falls inside blocked ranges:
   - IPv4: `0.0.0.0/8`, `10.0.0.0/8`, `100.64.0.0/10` (CGNAT), `127.0.0.0/8`, `169.254.0.0/16` (link-local & cloud metadata), `172.16.0.0/12`, `192.168.0.0/16`, `224.0.0.0/4`, `240.0.0.0/4`.
   - IPv6: `::1/128`, `::/128`, `fc00::/7`, `fe80::/10`, `ff00::/8`, IPv4-mapped `::ffff:0:0/96` (checked against IPv4 blocklist).
4. **IP Pinning (Defeats DNS Rebinding):** Pass a custom `lookup` function to Node's `http`/`https`/`tls`/`net` clients returning the already-validated IP so the OS never re-resolves DNS between validation and connect.
5. **Manual Redirect Following:** Disable Axios/Node automatic redirects (`maxRedirects: 0`). Follow `301/302/307/308` manually up to 5 hops, running `resolveAndValidate()` on every `Location` header before connecting.
6. **Timeouts & Rate Limit:** Max 5s per probe, 15s total scan budget, max 10 scans/minute per organization.

### 3.3 Passive Checks & Canonical Control Mappings

| Analyzer | Exact Checks Performed | Findings Produced (Severity) | Mapped Canonical Control (NIST CSF 2.0) |
|---|---|---|---|
| **TLS** | Connect to port 443 with SNI; inspect `protocol` using exact allowlist (`TLSv1.3`, `TLSv1.2` = OK; `TLSv1.1` = High; `TLSv1` / `SSLv3` = Critical — **fixes the `.includes("TLSv1")` bug!**); verify `authorized` CA chain & hostname match; check cert `valid_to` (`< 0d` expired, `< 30d` expiring soon). | `TLS_UNAVAILABLE` (High), `TLS_UNTRUSTED_CERT` (High), `TLS_EXPIRED` (Critical), `TLS_EXPIRING_SOON` (Medium), `TLS_WEAK_PROTOCOL` (High/Critical) | `CTRL-ENC-TRANSIT` (`PR.DS-02`) |
| **Redirects** | **Always** probe `http://<hostname>` explicitly (even if user typed `https://`) and inspect hop chain to final URL. | `NO_HTTPS_REDIRECT` (High — HTTP serves 200 without redirecting to HTTPS), `INSECURE_REDIRECT_HOP` (Medium) | `CTRL-ENC-TRANSIT` (`PR.DS-02`) |
| **HTTP Headers & Cookies** | Parse `Content-Security-Policy` per directive (not raw substring); check `Strict-Transport-Security` (`max-age >= 31536000`); `X-Content-Type-Options: nosniff`; `X-Frame-Options` or CSP `frame-ancestors`; `Referrer-Policy`; `Permissions-Policy`; inspect `Set-Cookie` for `Secure`, `HttpOnly`, `SameSite`; flag `Server` / `X-Powered-By` version leaks; flag `Access-Control-Allow-Origin: *` combined with `Access-Control-Allow-Credentials: true`. | `HSTS_MISSING` (Medium), `HSTS_WEAK` (Low), `CSP_MISSING` (Medium), `CSP_UNSAFE_DIRECTIVE` (Medium), `XCTO_MISSING` (Low), `XFRAME_MISSING` (Low), `COOKIE_MISSING_SECURE` (High on HTTPS), `COOKIE_MISSING_HTTPONLY` (Medium), `CORS_WILDCARD_CREDENTIALS` (High), `SERVER_BANNER_LEAK` (Low) | `HSTS`/`COOKIE_SECURE` → `CTRL-ENC-TRANSIT` (`PR.DS-02`); Headers/CORS → `CTRL-WEB-HARDENING` (`PR.PS-01`) |
| **DNS Hygiene** | Query `A/AAAA`, `TXT` (SPF `v=spf1` + lookup check, `_dmarc.<domain>` policy `p=none/quarantine/reject`), `CAA`, and `DNSSEC` (`AD` flag / DS record). | `DNS_RESOLUTION_FAILED` (High), `DMARC_MISSING` (Medium), `DMARC_POLICY_NONE` (Low), `SPF_MISSING` (Medium), `CAA_MISSING` (Low) | `CTRL-DOMAIN-DNS` (`PR.PS-01` / `ID.RA-01`) |
| **Exposed Ports** *(Verified org domains ONLY)* | Non-intrusive TCP connect probe (2s timeout) against pinned IP on high-risk public service ports: `21` (FTP), `22` (SSH), `23` (Telnet), `3306` (MySQL), `5432` (Postgres), `6379` (Redis), `27017` (MongoDB), `3389` (RDP). Skipped on unverified domains and `/check-url` quick-scans. | `EXPOSED_DB_PORT` (Critical: 3306/5432/6379/27017), `EXPOSED_TELNET` (Critical: 23), `EXPOSED_RDP` (High: 3389), `EXPOSED_FTP` (High: 21), `EXPOSED_SSH` (Medium: 22) | `CTRL-NET-EXPOSURE` (`PR.IR-01` / `ID.AM-01`) |

### 3.4 Scan Scoring & Scan-Over-Scan Diffing
- **Asset Technical Score:** `max(0, 100 - Σ severityWeight)` where `Critical = 30`, `High = 20`, `Medium = 10`, `Low = 5`.
- **Scan Diff (`scan.diff.ts`):** When an asset has a previous scan (`previousScan`), compute deterministic diff stored in `diff_json`:
  - `new_findings`: finding types present now that were absent before (regression alert)
  - `resolved_findings`: finding types previously open that are now gone (auto-eligible for POA&M re-verification!)
  - `score_delta`: `current.score - previous.score`

---

## Feature 4: Reusable Org Evidence Vault (`modules/evidence`)

### 4.1 Upload & Verification Flow
1. Contributor uploads a file (`POST /api/v1/orgs/:orgId/evidence`) with `{ title, doc_type, evidence_date, expires_at? }`.
   - Default `expires_at`: `evidence_date + 365 days` (user can shorten, e.g., 90 days for quarterly access reviews).
2. **Backend Validation Pipeline:**
   - Size ≤ 10 MB.
   - Read first 16 bytes → verify **magic bytes** match allowlisted types (`PDF`, `PNG`, `JPEG`, `DOCX/ZIP`, or valid UTF-8 text/JSON/CSV). Reject spoofed extensions (`422`).
   - Compute `sha256_hash` of the raw buffer.
   - Upload to private Supabase Storage bucket at `org/${orgId}/evidence/${evidenceId}.${safeExt}`.
   - Insert `evidence_artifacts` row with `auditor_status = 'pending'`.
3. **Multi-Control Linking:** Contributors attach any vault item to 1 or many `control_assessments` via `control_assessment_evidence` (no duplicate file uploads for a master security policy).
4. **Auditor Verification:** Auditor downloads via 5-minute signed URL (`GET /evidence/:id/download`), inspects the artifact, and sets `auditor_status` to `verified` or `rejected` (with required `auditor_note` on rejection).
5. **Freshness & Post-Finalization Immutability Rules *(Design Call)*:**
   - **Freshness:** An evidence artifact is **fresh** for an assessment `(period_start, period_end)` iff:
     ```ts
     evidence.auditor_status !== "rejected" &&
     evidence.expires_at >= assessment.period_end
     ```
     If `evidence.expires_at < assessment.period_end`, the rules engine attaches flag `STALE_EVIDENCE` to every control relying on it.
   - **Finalization Lock & Snapshot:** Once an assessment is `finalized`, any `evidence_artifacts` row linked to it cannot be deleted or overwritten in storage. In addition, `control_assessments.evidence_snapshot_json` freezes `{ evidence_id, title, sha256_hash, evidence_date, expires_at, auditor_status, verified_by, verified_at }` at finalization time so Period 1 reports never mutate even if Period 2 rejects or expires the same vault artifact later.

---

## Feature 5: Unified CCF Assessment Workspace & Frictionless UX

### 5.1 Step-by-Step User Flow
1. **Create Assessment Modal:**
   - Pick Framework (default: **NIST CSF 2.0**), Audit Period (`period_start` → `period_end`, overlap check warns/blocks duplicate active periods for the same framework), Target Maturity (default `3.0`), and optional **"Carry Forward from Previous Finalized Audit"** checkbox.
2. **Step 1 — Quick Scoping & In-Scope Assets (2 minutes):**
   - Select active org assets in scope (with one-click **"Scan All Web Assets"** button).
   - Answer 4–6 plain yes/no scoping questions (e.g., *"Do you operate public web applications?"*, *"Do you use third-party SaaS/vendors for sensitive data?"*, *"Do you manage physical on-premise data centers?"*).
   - Controls whose `scoping_tags` don't match are automatically pre-marked `is_applicable = false` (`N/A` — excluded from score denominators, still toggleable anytime).
3. **Step 2 — 6-Function Collaborative Workspace (Non-Linear, Auto-Saved):**
   - **Left Sidebar:** Shows all 6 NIST CSF 2.0 functions (`GV`, `ID`, `PR`, `DE`, `RS`, `RC`) with live completion counters, conflict/warning badges, and role filter pills (`All` | `My Assigned` | `Technical` | `Governance` | `Business`).
   - **Control Card Layout:**
     - Control title + plain-English question + mapped framework tags (`NIST PR.DS-02` *[future: `ISO A.8.24`]*).
     - **5 Plain-English Maturity Cards** (not bare numbers) + **`N/A`** toggle:
       - `1 — Ad-hoc / None`: No formal practice exists.
       - `2 — Informal`: Done reactively by individuals; undocumented.
       - `3 — Documented & Repeatable`: Written policy/process followed consistently *(Evidence recommended)*.
       - `4 — Measured & Monitored`: Enforced technically and monitored continuously *(Evidence + clean telemetry)*.
       - `5 — Optimized & Verified`: Continuously tested, automated, and independently audited.
     - **Inline Telemetry Panel:** Automatically surfaces any open `asset_scan_findings` from in-scope assets mapped to this control (with red warning banner if the current selection triggers `EVIDENCE_CONFLICT`).
     - **Inline Evidence Drawer:** Pick existing files from the Org Evidence Vault or upload a new file directly without leaving the control.
     - **Auto-Save:** Clicking a maturity card, note, or evidence link debounces (500ms) a `PUT /assessments/:id/controls/:controlId`, recalculates deterministic flags & scores immediately, and shows *"Saved"*.

---

## Feature 6: Deterministic Verification Rules & SP 800-30 Risk Engine (`backend/src/engine/`)

This entire module is **pure TypeScript with zero I/O** so every rule is 100% unit-tested and reproducible.

### 6.1 Deterministic Verification Rules (`rules.engine.ts`)

Evaluated every time a control answer is saved, evidence is linked/verified, or a linked asset scan completes.

**Control-to-Asset Mapping & Passing-Scan Definition *(Design Call)*:**
- Each canonical control declares `applicable_asset_types` (e.g., `["web_app", "api"]` for `CTRL-ENC-TRANSIT`, `["web_app", "api", "server"]` for `CTRL-NET-EXPOSURE`, `[]` for org-wide governance controls). No extra per-assessment asset-to-control join table is required.
- `passingLinkedAssetScanForControl` is `true` iff:
  1. `control.applicable_asset_types` includes at least one scannable type (`web_app` or `api`) AND there is ≥ 1 matching in-scope asset with a URL, AND
  2. **Every** matching in-scope scannable asset has a fresh scan (`scanned_at >= assessment.period_start` or within the last 30 days while in `draft`) with **zero open `High` or `Critical` findings** mapped to this control *(minor `Low`/`Medium` informational findings like `CAA_MISSING` or `SERVER_BANNER_LEAK` still show as advisories/POA&M items but do not fail the R3 passing-scan check)*.

```ts
export interface RuleEvaluationResult {
  flags: ("UNVERIFIED_CLAIM" | "EVIDENCE_CONFLICT" | "STALE_EVIDENCE")[];
  effective_maturity: number | null; // null if N/A or unanswered
}
```

| Rule | Exact Condition | Effect on `flags` | Effect on `effective_maturity` |
|---|---|---|---|
| **R1 — Not Applicable** | `is_applicable === false` | `[]` | `null` (excluded from domain/overall averages) |
| **R2 — Stale Evidence** | Any linked evidence has `expires_at < assessment.period_end` | Add `STALE_EVIDENCE` | Stale evidence does **not** count as valid proof for R3 |
| **R3 — Soft Evidence Gate (`UNVERIFIED_CLAIM`)** | `claimed_maturity >= 3` AND (`freshNonRejectedEvidence.length === 0` AND `passingLinkedAssetScanForControl === false`) | Add `UNVERIFIED_CLAIM` | Cap `effective_maturity = Math.min(effective_maturity, 2.5)` until valid evidence is attached *(at finalization, evidence must be `verified`)* OR auditor records an explicit R5 override |
| **R4 — Scan Contradiction (`EVIDENCE_CONFLICT`)** | `claimed_maturity >= 4` AND an in-scope **High-CIA** asset (`c/i/a === 'high'`) has an **open `High` or `Critical` scan finding** mapped to this control | Add `EVIDENCE_CONFLICT` | **Auto-cap `effective_maturity = Math.min(effective_maturity, 2.0)`** unless overridden by an auditor (R5) |
| **R5 — Auditor Override** | `auditor_override_maturity !== null` AND `auditor_override_reason.trim().length >= 15` | Keeps conflict/unverified badge for transparency, marks `overridden = true` | `effective_maturity = auditor_override_maturity` (logged in `audit_logs`) |

*Priority order:* R1 → R2 → start with `effective = claimed_maturity` → apply R3 → apply R4 → apply R5 (auditor override wins with mandatory ≥15-char audit trail).
*Note on approving an `UNVERIFIED_CLAIM` control without R5:* Simply clicking `approved` acknowledges the control with its deterministic `2.5` cap intact; to lift the cap to `claimed_maturity` without evidence, the auditor must explicitly use R5 (`auditor_override_maturity` + reason).

### 6.2 NIST SP 800-30 Risk Calculation (`risk.engine.ts`)

1. **Asset-Driven Impact (`inherent_impact`, scale 1–5) *(Design Call)*:**
   - Filter in-scope assets to those matching `control.applicable_asset_types`.
   - If matching in-scope assets exist → `inherent_impact = max(asset.cia_impact_score)` across those matching assets.
   - If `control.applicable_asset_types` is empty (org-wide governance/process control) or no assets match that type → `inherent_impact = max(all in-scope asset.cia_impact_score)` (default `3.0` if zero assets in scope).
2. **Exposure-Adjusted Likelihood (`inherent_likelihood`, scale 1–5):**
   - Base likelihood starts from org baseline (default `3.0`, editable per control/domain by `security_lead`).
   - If linked assets have open **`Critical`** findings on this control → `likelihood = Math.min(5, base + 1.5)`.
   - If open **`High`** findings → `likelihood = Math.min(5, base + 1.0)`.
   - If open **`Medium`** findings → `likelihood = Math.min(5, base + 0.5)`.
3. **Inherent & Residual Risk (scale 0–25):**
   ```ts
   inherent_score = Number((inherent_likelihood * inherent_impact).toFixed(2));
   control_effectiveness = effective_maturity / 5; // 0.2 to 1.0
   residual_score = Number((inherent_score * (1 - control_effectiveness * 0.85)).toFixed(2));
   // Note: max 85% risk reduction at Maturity 5 — in real risk management,
   // residual risk is never literally 0.00!
   ```
4. **Risk Tier Classification:**
   - `<= 5.0` → `LOW`
   - `<= 10.0` → `MEDIUM`
   - `<= 15.0` → `HIGH`
   - `> 15.0` → `CRITICAL`
5. **Domain & Overall Rollup (`assessment_domain_results`):**
   - Computed over all applicable (`is_applicable === true`) controls in each of the 6 NIST CSF 2.0 domains (`GV`, `ID`, `PR`, `DE`, `RS`, `RC`):
     - `avg_effective_maturity` (weighted by `control.weight`)
     - `avg_target_maturity`
     - `maturity_gap = max(0, avg_target_maturity - avg_effective_maturity)`
     - `avg_residual_risk`
     - `open_conflicts_count`, `unverified_count`

---

## Feature 7: Audit State Machine & Independent Auditor Review Queue

### 7.1 Valid State Transitions

```mermaid
stateDiagram-v2
    [*] --> draft : Create Assessment
    draft --> submitted : Submit (security_lead / org_admin)\n[Snapshots assets & scans]
    submitted --> revision_required : Auditor requests changes\n[Per-control comments required]
    revision_required --> submitted : Team updates & resubmits\n[Refreshes snapshot]
    submitted --> finalized : Auditor approves & finalizes\n[Immutable lock + POA&M auto-gen]
    finalized --> [*]
```

| Transition | Allowed Role | Preconditions & Side Effects |
|---|---|---|
| `draft → submitted` | `org_admin`, `security_lead` | All applicable controls must have `claimed_maturity` set (or `N/A` + justification). Freezes `assessment_asset_snapshots`. Sets `submitted_by`, `submitted_at`. Writes `audit_logs`. |
| `submitted → revision_required` | `auditor` *(SoD enforced)* | Requires at least one control marked `revision_required` with an `auditor_comment`. **Partial unlock *(Design Call)*:** unlocks **only** controls marked `revision_required` for contributor edits & evidence updates; already-`approved` controls, scoping, and asset scope stay locked. Writes `audit_logs`. |
| `revision_required → submitted` | `org_admin`, `security_lead` | Re-evaluates deterministic rules on updated controls, refreshes linked scan references on unlocked controls, re-queues for auditor. |
| `submitted → finalized` | `auditor` *(SoD enforced)* | **Finalization Preconditions *(Design Call: Review-by-Exception + Strict Evidence Check)*:**<br>1. Zero controls in `revision_required`.<br>2. Every control flagged `EVIDENCE_CONFLICT` is either resolved by clean re-scan OR explicitly handled by auditor (accept capped `2.0` score or record R5 `auditor_override_reason`).<br>3. Every linked evidence artifact backing a control with `claimed_maturity >= 3` must be explicitly `verified` (not `pending` or `rejected`); controls with only `pending`/`rejected` evidence fail finalization until verified or unlinked.<br>4. Unflagged controls with `claimed_maturity <= 2` or verified evidence may remain `pending` (review-by-exception) and are implicitly accepted on finalization.<br>**Side Effects:** Freezes `evidence_snapshot_json`, recomputes & freezes `assessment_domain_results` + `assessments` summary fields, **locks all rows permanently**, locks referenced vault artifacts against deletion/overwrite, triggers POA&M auto-generation, and writes `audit_logs`. |
| *Forbidden* | Any | Modifying answers, deleting snapshots, or running `generate-summary` on a `finalized` assessment returns `409 Conflict` (`ASSESSMENT_LOCKED`). |

### 7.2 Auditor Review Queue UX (`/auditor`)
- Shows all `submitted` assessments across the auditor's assigned organizations, sorted by conflict/unverified count.
- Clicking an assessment opens a **Split Review View**:
  - Top bar: Flag filter pills (`All Controls` | `Conflicts` | `Unverified` | `Stale Evidence`).
  - Per control: Claimed vs. Effective maturity, linked asset scan findings, downloadable evidence files (with inline Verify/Reject buttons), optional Override Maturity + mandatory Justification field, and Approve / Request Revision action.
  - Finalize drawer: Auditor writes `auditor_summary` and clicks **Approve & Finalize** (irreversible confirmation modal).

---

## Feature 8: Gap Report, Auto-Generated POA&M & Re-Audit Carry-Forward

### 8.1 Auto-Generated POA&M Triggers (On Finalization)
When an assessment transitions to `finalized`, the backend automatically creates `poam_items` (deduplicated per org/assessment) for:
1. **Control Gaps:** Every applicable control where `effective_maturity < target_maturity` (Priority derived from `residual_score` tier: `CRITICAL` / `HIGH` / `MEDIUM` / `LOW`).
2. **Open Technical Findings:** Every open `High` or `Critical` `asset_scan_findings` record on an in-scope asset that isn't already tracked by an active POA&M item.

### 8.2 POA&M Lifecycle & Closed-Loop Verification
```text
open ──► in_progress ──► pending_reverify ──(re-scan clean OR auditor sign-off)──► remediated
  │
  └──(org_admin ONLY, with written acceptance_reason)──► accepted_risk
```
- **Risk Acceptance Authority *(Design Call)*:** Only `org_admin` (the business risk owner) can mark a POA&M item `accepted_risk` with a mandatory `acceptance_reason`; `auditor` retains full visibility and can comment, preserving auditor independence.
- **One-Click Re-Verify:** For scan-backed POA&M items, clicking **"Re-Scan & Verify"** triggers a fresh passive scan on the linked asset. If the finding disappears in `scan.diff.ts` (`resolved_findings`), the item automatically transitions to `remediated` and records `reverified_scan_id`.

### 8.3 Re-Audit Carry-Forward (Next Period)
When creating Period `N+1` with `carry_from_assessment_id = Period_N.id`:
1. Copies `scoping_answers_json`, in-scope `active` assets (skipping `retired` ones), and per-control `target_maturity` + `is_applicable`.
2. Copies prior `claimed_maturity` and `contributor_note` from Period `N`.
3. Automatically re-links only **non-expired, non-rejected** `evidence_artifacts` (`expires_at >= new_period_end`); expired evidence is skipped and surfaced in a **"Needs Fresh Evidence"** banner so the team sees immediately what needs renewal.
4. Triggers fresh rule evaluation against each asset's **latest** scan.

### 8.4 Gap Report & Executive PDF
- **In-App Report (`/assessments/:id/report`):**
  - Overall Maturity vs. Target, Residual Risk Score & Tier, 6-Function Radar/Bar Breakdown (`GV`, `ID`, `PR`, `DE`, `RS`, `RC`), In-Scope Asset Risk Table, Contradictions & Auditor Overrides Summary, Prioritized POA&M Action List, and Deterministic Executive Summary (generated from real domain gaps and open findings—no generic placeholder text).
- **Executive PDF Export:** Clean Assetra-branded PDF rendering the exact frozen report data.

---

## Feature 9 (Future Work — M5): Per-Org AI Audit Copilot

Strictly isolated as **Future Work (M5)** after M1–M4 ship and pass verification:
- **Tenant-Isolated Context Builder:** Before calling DeepSeek, backend fetches *only* rows where `organization_id = req.orgId` (org profile, active assets, latest open scan findings, latest assessment domain gaps, and open POA&M items) — zero cross-org queries.
- **Grounded Remediation Chat (`/bot`):** Answers org-specific questions (*"Give me the exact Nginx headers to fix our 3 failing findings on portal.acme.com"*, *"Which NIST domain has our biggest gap this quarter?"*) grounded strictly in the org's structured facts.
- **Optional Evidence Pre-Read Helper:** Reuses `pdf-parse` / `mammoth` / `tesseract.js` to show auditors candidate excerpts from long uploaded policy PDFs—**advisory only**, never modifying `auditor_status` or `effective_maturity`.
- **Fail-Open Core:** If `DEEPSEEK_API_KEY` is missing or DeepSeek errors, `/bot` degrades gracefully while all of M1–M4 continues working without interruption.
