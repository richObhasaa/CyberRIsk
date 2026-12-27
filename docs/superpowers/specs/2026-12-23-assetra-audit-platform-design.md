# Assetra — Cybersecurity Risk & Audit Platform Design Specification

- **Date:** 2026-12-23
- **Product Name:** Assetra *(replaces legacy "CyberRisk" naming across UI, API, Swagger, User Manual, and PDF reports)*
- **Status:** Draft for Review
- **Companion Document:** [2026-12-23-assetra-core-features-detail.md](./2026-12-23-assetra-core-features-detail.md) *(detailed feature flows, deterministic rules, SP 800-30 math, scanner checks, state transitions, and UX specs)*

---

## 1. Intent & Why

Assetra began as a multi-module assignment prototype with three disconnected silos: a stateless URL checker (`/check-url`), an honor-system NIST questionnaire (`/assessment`) with no evidence or auditor UI, and a keyword-gated DeepSeek wrapper (`/bot`). Its backend also contained critical security flaws (org-admin takeover on duplicate org names, service-role IDOR, unauthenticated SSRF/port scanning, a `TLSv1` string-match bug falsely flagging TLS 1.2/1.3 as Critical, and a broken assessment state machine).

This redesign transforms Assetra into a **real-world, evidence-driven cybersecurity audit platform** built for **internal security teams** managing one or multiple organizations.

**Core Engineering Principle — Deterministic Core First:**
> If the LLM API key is unplugged, Assetra still functions 100% end-to-end: asset inventory, passive external scanning, control assessment, evidence vaulting, contradiction detection, NIST SP 800-30 risk scoring, independent auditor sign-off, gap analysis, and POA&M tracking all run deterministically with zero LLM dependency.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
1. **Multi-Org RBAC & Separation of Duties:** Support internal security teams managing multiple organizations with strict tenant isolation and enforceable roles (`org_admin`, `security_lead`, `contributor`, `auditor`), where preparers/editors can never approve or finalize their own audits.
2. **Framework-Agnostic Common Control Framework (CCF):** Decouple canonical internal controls from compliance frameworks. Ship **NIST CSF 2.0** (all 6 functions: `GV`, `ID`, `PR`, `DE`, `RS`, `RC`) first; enable plugging in **ISO 27001:2022** later via data seeding with zero architectural rewrite.
3. **Correlated Dual-Track Audit:** Connect persistent org assets (`organization_assets`), agentless passive external scans (`asset_scans`), a reusable org evidence vault (`evidence_artifacts`), and control assessments (`control_assessments`) through a deterministic verification & contradiction engine.
4. **Frictionless Audit UX:** Replace the bare 1–5 radio table with progressive scoping, `N/A` support, auto-saved non-linear 6-function navigation, role-tagged multi-contributor collaboration, plain-English maturity rubrics, and inline scan warnings.
5. **Actionable Post-Audit Lifecycle:** Produce Current-vs-Target gap reports, auto-generate prioritized POA&M remediation items, export executive PDFs, and support carry-forward into the next audit period.
6. **Security by Design:** Fix all audited security flaws (SSRF with IP pinning, `httpOnly` cookie sessions, tenant-scoped authorization, magic-byte file verification, rate limiting, Helmet headers, Zod input validation).

### Non-Goals (Out of Scope for M1–M4)
- **Custom Endpoint Agents:** No installable laptop/server agents (e.g., osquery/Wazuh). Endpoint controls use evidence uploads or structured tool exports.
- **Cloud/IdP OAuth Integrations (Vanta-style):** No AWS/Okta/GitHub live API connectors in M1–M4; passive external scanning + evidence vault cover technical proof first.
- **Intrusive / Active Exploitation Scanning:** No SQLi/XSS fuzzing, brute-forcing, or credentialed pentesting. Scans remain strictly passive and non-destructive.
- **Per-Org AI Audit Chatbot:** Explicitly scoped as **Future Work (M5)**; however, every table in M1–M4 enforces strict `organization_id` isolation so M5 plugs in safely later.

### Anti-Goals (Failure Conditions Even If Code Compiles)
- Allowing an LLM to determine compliance scores or bypass auditor verification.
- Allowing any authenticated user to read/modify another organization's assets, scans, evidence, or assessments (IDOR).
- Allowing the URL scanner to probe localhost, RFC1918 private subnets, or cloud metadata IPs (`169.254.169.254`).
- Keeping dead assignment prototypes (`/audit/v1`, `/audit/v2`, `/admin` demo stub, unused backend routes) on `main`.

---

## 3. Target Users & Roles (RBAC)

| Role | Typical Persona | Key Capabilities | Restrictions |
|---|---|---|---|
| `org_admin` | Security Director / Org Owner | Manage org profile & members (via copyable invite links), assign roles, verify org domains (DNS TXT), create/archive assets, create/manage assessments, submit assessments, accept POA&M risk (with rationale), view all reports | **Strictly 1 role per org:** cannot review or finalize assessments (Separation of Duties) |
| `security_lead` | Security Manager / GRC Lead | Create assessments, configure scoping & target maturity, assign control sections to contributors, verify org domains, trigger asset scans, upload evidence, submit assessment, manage POA&M | Cannot manage org admin roles or accept POA&M risk; cannot review/finalize assessments |
| `contributor` | IT Engineer, DevOps, HR, Legal *(tagged `technical` / `governance` / `business`)* | Edit draft answers & upload evidence for assigned/matching controls, trigger scans on org assets, update assigned POA&M items | Cannot create/delete orgs, change member roles, submit assessments, accept risk, or review/finalize |
| `auditor` | Independent Internal / External Auditor | View all org assets, scans, evidence, and submitted assessments; verify/reject evidence; add per-control review notes; override `EVIDENCE_CONFLICT` / `UNVERIFIED_CLAIM` with written justification; request `revision_required`; `approve & finalize` immutable snapshot; reverify POA&M items | Read-only on draft editing; **cannot** edit contributor answers directly; **cannot** accept business risk; **cannot** review/finalize if they ever created, edited, or submitted the assessment |

*Note on Platform Super-Admin & Access:* Public self-registration is enabled (`POST /api/v1/auth/register`). Creating an org makes the creator `org_admin` of that **brand-new** org only (strictly forbidding joining an existing org by guessing its name). Strictly one role per user per org (`UNIQUE(organization_id, user_id)`). *(Design Call: single role per org & no contributor submit delegation to keep RBAC unambiguous.)*

---

## 4. Legacy Cleanup & Archive Plan

Before building M1 on `main`, legacy assignment prototypes are archived off `main` (e.g., on an `archive/legacy-v1-v2` git branch/tag created manually by the user—never pushed to `main`) and removed from `main`:

- **Remove from Frontend (`main`):**
  - `frontend/app/audit/` (`/audit`, `/audit/v1`, `/audit/v2`)
  - `frontend/app/admin/` and `frontend/app/lib/demoApi.ts`
  - Duplicate stub dashboards (`frontend/app/user-dashboard/`, `frontend/app/auditor-dashboard/`, `frontend/app/admin-dashboard/`) → replaced by unified, role-aware dashboard routes under `/dashboard/*`
  - `frontend/app/lib/assessment.ts` (duplicate API wrapper)
  - Unused backend packages in `frontend/package.json` (`helmet`, `multer`, `pdf-parse`, `mammoth`, `tesseract.js`, legacy `tailwind: ^2.2.0`)
- **Remove from Backend (`main`):**
  - `backend/src/routes/audit.routes.js`
  - `backend/src/auth/verifyToken.ts` (unused JWKS file; consolidated into single auth middleware)
  - `backend/chatbot/` unmounted duplicates (`routes/chat.ts`, `services/aiservice.ts`, `services/supabaseService.ts`, `utils/upload.js`)
  - Empty `backend/services/assessment.service.ts`
  - `tets.html` at repo root
- **Rebrand & Update Docs:**
  - Replace all "CyberRisk" copy with **Assetra** across landing page, navbar, user manual, `backend/swagger.yaml`, `README.md`, and PDF generator.
  - Rewrite `frontend/app/user-manual/` to match the actual Assetra workflow (drop legacy OWASP checklist/override copy).

---

## 5. Architectural Approaches Considered

| Approach | Summary | Tradeoffs | Decision |
|---|---|---|---|
| **1. Modular Monolith on Current Stack** | Refactor `backend/` (Express + TS) and `frontend/` (Next.js 16 App Router) into strict domain modules backed by Supabase Postgres (versioned SQL migrations + RLS) and Supabase Storage. Isolate `scanner/` and `engine/` cleanly inside `backend/src/`. | Zero new infrastructure (no Redis/broker), fast iteration, full local dev parity, cleanly separable scanner boundary if bulk scaling is needed later. | **Selected** |
| **2. Queue-Backed Microservice Split** | Move passive scanner into a separate egress-isolated container with Redis + BullMQ jobs and SSE/polling progress. | Better network isolation & bulk scan throughput (100+ domains), but adds Redis + multi-service ops overhead before core GRC ships. | Rejected for M1–M4 *(upgrade path preserved via `scanner/` module boundary)* |
| **3. Next.js Full-Stack Consolidation** | Delete Express backend and move everything into Next.js Route Handlers. | Single runtime, but discards existing Express/OpenAPI layer and breaks raw TCP/TLS socket scanning (`net.Socket`/`tls`) on serverless runtimes. | Rejected |

---

## 6. High-Level System Architecture (Approach 1)

```mermaid
flowchart TB
    subgraph Client["Frontend — Next.js 16 App Router (http://localhost:3000)"]
        Nav["App Shell & Role-Aware Nav"]
        OrgUI["/org — Org Switcher, Members & RBAC"]
        AssetUI["/assets — Persistent Org Asset Registry"]
        ScanUI["/check-url — Standalone Quick-Scan + Save to Asset"]
        AssessUI["/assessments/[id] — Unified 6-Function Workspace"]
        VaultUI["/evidence — Reusable Org Evidence Vault"]
        AuditQ["/auditor — Independent Review Queue"]
        PoamUI["/poam — Gap Report & Remediation Tracker"]
        ManualUI["/user-manual — Assetra Documentation"]
    end

    subgraph API["Backend — Express + TypeScript Modular Monolith (http://localhost:4000/api)"]
        MW["Security Boundary\nHelmet • CORS • Rate Limiter • httpOnly Cookie Auth • Zod Validation • Org RBAC Guard"]
        AuthM["modules/auth"]
        OrgM["modules/organizations"]
        AssetM["modules/assets"]
        ScanM["modules/scanner\nSSRF IP-Pinned Passive Checks\nDNS • TLS • Headers • Cookies • Redirects • Ports"]
        CCFM["modules/frameworks\nCommon Control Framework (NIST CSF 2.0)"]
        AssessM["modules/assessments\nState Machine • Scoping • Carry-Forward"]
        EvidM["modules/evidence\nMagic-Byte Check • SHA-256 • Expiry"]
        EngineM["engine/\nDeterministic Verification Rules\nSP 800-30 Risk & Gap Calculator"]
        PoamM["modules/poam & modules/reports"]
    end

    subgraph Infra["Supabase Platform"]
        SAuth["Supabase Auth"]
        SPG[("Supabase Postgres\nVersioned SQL Migrations + Tenant RLS")]
        SStore[("Supabase Storage\nPrivate Bucket: evidence-vault")]
    end

    subgraph Ext["External Network"]
        Targets["Public Web Assets\n(IP-Pinned, Private CIDRs Blocked)"]
    end

    Client -- "HTTPS / Credentials: include\n(httpOnly Cookies)" --> MW
    MW --> AuthM & OrgM & AssetM & ScanM & CCFM & AssessM & EvidM & PoamM
    AssessM & ScanM & EvidM --> EngineM
    AuthM --> SAuth
    OrgM & AssetM & ScanM & CCFM & AssessM & EvidM & PoamM --> SPG
    EvidM --> SStore
    ScanM --> Targets
```

### Backend Directory Layout (`backend/src/`)
```text
backend/
├── supabase/
│   ├── migrations/              # Ordered SQL migrations (001_core_rbac.sql ... 006_poam_audit.sql)
│   └── seed/                    # NIST CSF 2.0 canonical controls + framework mapping seed
├── src/
│   ├── index.ts                 # Express app bootstrap (helmet, cors, cookie-parser, rate-limit)
│   ├── config/env.ts            # Zod-validated env config
│   ├── db/supabase.ts           # Admin client (migrations/auth) + user-scoped client helper
│   ├── middleware/
│   │   ├── requireAuth.ts       # Validates httpOnly access_token cookie (or Bearer for API clients)
│   │   ├── requireOrgRole.ts    # Enforces org membership + allowed roles + tenant scoping
│   │   ├── validate.ts          # Zod request body/query/params validator
│   │   └── rateLimit.ts         # Auth & scanner rate limiters
│   ├── engine/                  # Pure deterministic logic (zero I/O, 100% unit-testable)
│   │   ├── rules.engine.ts      # Soft gate, contradiction cap, stale evidence rules
│   │   ├── risk.engine.ts       # CIA impact, exposure likelihood, inherent/residual/gap math
│   │   └── scan.diff.ts         # Scan-over-scan regression/improvement differ
│   └── modules/
│       ├── auth/
│       ├── organizations/
│       ├── assets/
│       ├── scanner/             # SSRF guard + DNS/TLS/Header/Cookie/Redirect/Port analyzers
│       ├── frameworks/          # CCF frameworks, domains, requirements, canonical controls
│       ├── assessments/         # Assessment CRUD, scoping, autosave, state machine, carry-forward
│       ├── evidence/            # Upload, magic-byte validation, SHA-256, Storage signed URLs
│       ├── poam/                # Auto-generation & lifecycle tracking
│       └── reports/             # Function aggregation, gap analysis, audit snapshot export
```

---

## 7. Multi-Tenant CCF Data Model (Supabase Postgres)

**Cutover Strategy:** **Greenfield Supabase reset** for M1—apply clean ordered migrations (`001..006`) and seed NIST CSF 2.0 from scratch (no legacy prototype data to migrate). Every tenant table carries `organization_id UUID NOT NULL REFERENCES organizations(id)` with indexed lookups and Postgres RLS.

### Core Entity Groups

| Table | Purpose | Key Columns & Invariants |
|---|---|---|
| `organizations` | Tenant root | `id`, `name`, `slug` *(unique)*, `business_sector`, `employee_range`, `created_at` |
| `organization_members` | Multi-org RBAC *(strictly 1 role per org)* | `id`, `organization_id`, `user_id`, `role` (`org_admin` \| `security_lead` \| `contributor` \| `auditor`), `audience_tag` (`technical` \| `governance` \| `business` \| `null`), `invited_by`, `created_at`; `UNIQUE(organization_id, user_id)` |
| `organization_invites` | Safe member onboarding via copyable link | `id`, `organization_id`, `email`, `role`, `audience_tag`, `token_hash`, `expires_at` *(7 days)*, `accepted_at` *(M1 uses copyable invite URLs only; no third-party email provider)* |
| `organization_domains` | DNS TXT domain ownership verification *(gates TCP port scanning)* | `id`, `organization_id`, `domain` *(apex/root domain, lowercase)*, `verification_token` *(`assetra-verify=<random>`)*, `verified_at` *(nullable)*, `verified_by`, `created_at`; `UNIQUE(organization_id, domain)` |
| `organization_assets` | Persistent Org Asset Registry | `id`, `organization_id`, `name`, `asset_type` (`web_app` \| `api` \| `server` \| `database` \| `network` \| `endpoint` \| `saas`), `url` *(nullable)*, `hostname` *(nullable)*, `owner`, `location`, `environment` (`prod` \| `staging` \| `dev`), `confidentiality` (`low`\|`medium`\|`high`), `integrity` (`low`\|`medium`\|`high`), `availability` (`low`\|`medium`\|`high`), `cia_impact_score` *(computed numeric 1.0–5.0)*, `status` (`active` \| `retired`), `created_at`, `updated_at` |
| `asset_scans` | Persisted passive technical scan records | `id`, `organization_id`, `asset_id` *(nullable for ad-hoc `/check-url` until linked)*, `scan_profile` (`passive_only` \| `passive_plus_ports`), `target_url`, `resolved_ip`, `score` (`0–100`), `summary_counts_json`, `observations_json`, `diff_from_scan_id` *(nullable)*, `diff_json`, `triggered_by`, `scanned_at` |
| `asset_scan_findings` | Normalized findings mapped to CCF controls | `id`, `scan_id`, `organization_id`, `asset_id`, `control_code` *(references `controls.code`)*, `finding_type`, `severity` (`low`\|`medium`\|`high`\|`critical`), `title`, `description`, `remediation_hint`, `evidence_detail_json`, `status` (`open` \| `resolved`) |
| `frameworks` | Pluggable compliance standards | `id`, `code` (`nist_csf_2`, `iso_27001_2022`), `name`, `version`, `is_active` |
| `framework_domains` | Functions / Clauses | `id`, `framework_id`, `code` (`GV`, `ID`, `PR`, `DE`, `RS`, `RC`), `name`, `sort_order` |
| `framework_requirements` | Subcategories / Annex A controls | `id`, `domain_id`, `code` (`PR.DS-02`, `A.8.24`), `title`, `description` |
| `controls` | **Canonical Internal Controls (CCF)** | `id`, `code` (`CTRL-ENC-TRANSIT`), `title`, `plain_question`, `audience_tag` (`technical`\|`governance`\|`business`), `applicable_asset_types` *(JSONB array, e.g. `["web_app","api"]`, `[]` for org-wide — Design Call)*, `scoping_tags` *(JSONB array, e.g. `["public_web", "cloud"]`)*, `rubric_json` *(plain-English descriptions for levels 1–5)*, `weight`, `default_target_maturity` |
| `control_framework_mappings` | Many-to-many CCF mapping | `control_id`, `requirement_id`, `PRIMARY KEY(control_id, requirement_id)` |
| `evidence_artifacts` | Reusable Org Evidence Vault | `id`, `organization_id`, `title`, `doc_type` (`policy`\|`screenshot`\|`log`\|`report`\|`config_export`), `storage_path`, `original_filename`, `mime_type`, `size_bytes`, `sha256_hash`, `evidence_date` *(date artifact represents)*, `expires_at`, `auditor_status` (`pending`\|`verified`\|`rejected`), `auditor_note`, `verified_by`, `verified_at`, `uploaded_by`, `created_at` *(deletion/overwrite blocked while referenced by any finalized assessment — Design Call)* |
| `assessments` | Periodic org audit record | `id`, `organization_id`, `framework_id`, `title`, `period_start`, `period_end`, `scoping_answers_json`, `target_maturity_default` *(default 3.0)*, `status` (`draft`\|`submitted`\|`revision_required`\|`finalized`), `created_by`, `submitted_by`, `submitted_at`, `finalized_by`, `finalized_at`, `overall_maturity`, `overall_residual_risk`, `overall_risk_tier`, `executive_summary`, `auditor_summary`, `carried_from_assessment_id` *(nullable)* |
| `assessment_editors` | Historical SoD contributor ledger *(Design Call)* | `assessment_id`, `user_id`, `first_action` (`create`\|`scoping`\|`asset_scope`\|`control_edit`\|`submit`), `recorded_at`, `PRIMARY KEY(assessment_id, user_id)` |
| `assessment_asset_snapshots` | Immutable in-scope asset snapshot | `id`, `assessment_id`, `organization_id`, `source_asset_id`, `snapshot_json` *(frozen name, url, env, C/I/A, impact score)*, `latest_scan_id` *(frozen scan reference at submission)*, `snapshotted_at` |
| `control_assessments` | Per-control response & deterministic evaluation | `id`, `assessment_id`, `organization_id`, `control_id`, `assigned_to` *(nullable user_id)*, `is_applicable` *(bool, default true)*, `na_justification`, `target_maturity`, `claimed_maturity` (`1–5` nullable), `effective_maturity` *(computed by rules engine)*, `inherent_likelihood`, `inherent_impact`, `inherent_score`, `residual_score`, `flags_json` *(`["UNVERIFIED_CLAIM", "EVIDENCE_CONFLICT", "STALE_EVIDENCE"]`)*, `evidence_snapshot_json` *(frozen evidence metadata & verification status at finalization — Design Call)*, `contributor_note`, `auditor_override_maturity` *(nullable)*, `auditor_override_reason`, `auditor_review_status` (`pending`\|`approved`\|`revision_required`), `auditor_comment`, `last_edited_by`, `updated_at`; `UNIQUE(assessment_id, control_id)` |
| `control_assessment_evidence` | Many-to-many link between controls & vault | `control_assessment_id`, `evidence_id`, `linked_by`, `linked_at`, `PRIMARY KEY(control_assessment_id, evidence_id)` |
| `assessment_domain_results` | Aggregated scores per Function/Domain *(replaces unused `assessment_function_results`)* | `id`, `assessment_id`, `domain_id`, `avg_claimed_maturity`, `avg_effective_maturity`, `avg_target_maturity`, `maturity_gap`, `avg_residual_risk`, `open_conflicts_count`, `unverified_count` |
| `poam_items` | Remediation tracker (Plan of Action & Milestones) | `id`, `organization_id`, `assessment_id`, `control_assessment_id` *(nullable)*, `scan_finding_id` *(nullable)*, `asset_id` *(nullable)*, `title`, `description`, `priority` (`critical`\|`high`\|`medium`\|`low`), `owner_user_id` *(nullable)*, `due_date`, `status` (`open`\|`in_progress`\|`pending_reverify`\|`remediated`\|`accepted_risk`), `acceptance_reason`, `accepted_by` *(nullable `org_admin` user_id)*, `reverified_scan_id`, `created_at`, `updated_at` |
| `audit_logs` | Append-only compliance & security trail | `id`, `organization_id`, `actor_user_id`, `entity_type`, `entity_id`, `action`, `before_json`, `after_json`, `ip_address`, `created_at` *(no UPDATE/DELETE permitted)* |

---

## 8. Security & Hardening Architecture (STRIDE & Three-Tier Boundaries)

### Trust Boundaries & STRIDE Controls

| Boundary | Primary Threat (STRIDE) | Mandatory Mitigation |
|---|---|---|
| **Client ↔ Express Auth** | Spoofing / XSS token theft | Move Supabase JWTs out of `localStorage` into **`httpOnly`, `Secure` (prod), `SameSite=Lax` cookies** set by Express; route frontend `/api/v1/*` through **same-site Next.js rewrites** (or same-site subdomains `app.*` + `api.*`) so `SameSite=Lax` works identically in dev and prod; strict auth rate limit (`10 req / 15 min`). |
| **API Tenant Boundary** | Elevation of Privilege / IDOR | Every org-scoped endpoint resolves `:orgId` through `requireOrgRole(allowedRoles)`. Never allow `create-organization` to join an existing org by name; require signed `organization_invites` (copyable link in M1). Enforce Postgres RLS alongside backend guards. |
| **Passive Scanner → External Internet** | SSRF / Third-Party Port Scan Abuse / DoS | Strict `http`/`https` allowlist; resolve all IPv4/IPv6 DNS records upfront; reject all private/loopback/link-local/multicast/reserved CIDRs (`127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `::1`, `fc00::/7`, `fe80::/10`); **pin resolved IP on outbound sockets** to defeat DNS rebinding; manual redirect hopping (max 5 hops, re-checking IP per hop); **TCP port probing restricted exclusively to registered org assets whose apex domain passed DNS TXT ownership verification** (`organization_domains`); ad-hoc `/check-url` runs passive DNS/TLS/HTTP/Header checks only; strict timeouts + per-org scan rate limit. |
| **Evidence Upload → Supabase Storage** | Tampering / Malicious Upload / Path Traversal | Enforce 10 MB cap; validate **magic bytes** (not just extension/MIME) for PDF, PNG, JPEG, DOCX, UTF-8 text; compute SHA-256 hash; store under deterministic UUID key `org/<org_id>/evidence/<uuid>.<ext>` in a **private** Supabase bucket served via short-lived signed URLs (5 min). Lock verified artifacts against deletion/overwrite while linked to a finalized assessment. |
| **Auditor Sign-Off** | Repudiation / Self-Approval | Backend invariant checks `assessment_editors` (full historical ledger of anyone who created, scoped, edited any control, or submitted the assessment) and rejects `review`/`finalize` if `actor_id` is present; every state transition writes an append-only `audit_logs` row. |
| **Future AI Copilot (M5)** | Prompt Injection / Cross-Tenant Leak | Partition all retrieval queries strictly by `req.orgId` in SQL (never rely on prompt filtering); treat uploaded PDF text and LLM output as untrusted data; validate/encode before rendering; never allow LLM output to mutate scores or status. |

---

## 9. API Surface Overview (`/api/v1/*`)

*(Full endpoint schemas and error contracts live in `backend/swagger.yaml`, updated as part of each milestone.)*

- **Auth:** `POST /auth/register`, `POST /auth/login` *(sets httpOnly cookies)*, `POST /auth/refresh`, `POST /auth/logout`, `GET /auth/me`
- **Organizations, Domains & RBAC:** `GET /orgs`, `POST /orgs`, `GET /orgs/:orgId/members`, `POST /orgs/:orgId/invites` *(returns copyable 7-day URL)*, `POST /invites/:token/accept`, `PATCH /orgs/:orgId/members/:memberId`, `DELETE /orgs/:orgId/members/:memberId`, `GET /orgs/:orgId/domains`, `POST /orgs/:orgId/domains`, `POST /orgs/:orgId/domains/:domainId/verify` *(checks DNS TXT `assetra-verify=<token>`)*
- **Assets:** `GET /orgs/:orgId/assets`, `POST /orgs/:orgId/assets`, `PATCH /orgs/:orgId/assets/:assetId`, `POST /orgs/:orgId/assets/:assetId/retire`, `POST /orgs/:orgId/assets/:assetId/scan` *(runs passive + ports if asset domain is verified, otherwise passive-only with a UI prompt to verify domain)*
- **Standalone Quick-Scan:** `POST /scanner/quick-scan` *(authenticated, SSRF-hardened, **passive-only — no port probing**)*, `POST /scanner/scans/:scanId/attach-asset`
- **Evidence Vault:** `GET /orgs/:orgId/evidence`, `POST /orgs/:orgId/evidence` *(multipart upload)*, `GET /orgs/:orgId/evidence/:evidenceId/download` *(signed URL)*, `PATCH /orgs/:orgId/evidence/:evidenceId/verify` *(auditor only)*
- **Frameworks (CCF):** `GET /frameworks`, `GET /frameworks/:code/controls`
- **Assessments:** `GET /orgs/:orgId/assessments`, `POST /orgs/:orgId/assessments` *(supports `carry_from_assessment_id`)*, `GET /orgs/:orgId/assessments/:id`, `PATCH /orgs/:orgId/assessments/:id/scoping`, `PUT /orgs/:orgId/assessments/:id/controls/:controlId` *(auto-save)*, `POST /orgs/:orgId/assessments/:id/controls/:controlId/evidence`, `POST /orgs/:orgId/assessments/:id/submit`, `POST /orgs/:orgId/assessments/:id/review` *(auditor)*, `POST /orgs/:orgId/assessments/:id/finalize` *(auditor)*, `GET /orgs/:orgId/assessments/:id/report`
- **POA&M:** `GET /orgs/:orgId/poam`, `PATCH /orgs/:orgId/poam/:poamId`, `POST /orgs/:orgId/poam/:poamId/reverify` *(re-scans linked asset to confirm fix)*

---

## 10. Phased Delivery Roadmap

| Milestone | Scope | Key Exit Criteria |
|---|---|---|
| **M1 — Foundation, Security, RBAC & CCF Schema** | Archive legacy routes off `main`; add SQL migrations + RLS + NIST CSF 2.0 CCF seed; switch to `httpOnly` cookie auth + `requireOrgRole` + Zod + Helmet + rate limits; multi-org switcher & invite flow; rebrand to **Assetra**. | Zero IDOR/org-takeover bugs; strict RBAC tests pass; legacy prototypes removed from `main`. |
| **M2 — Hardened Passive Scanner & Org Asset Registry** | Build SSRF-hardened `scanner/` (fix `TLSv1` bug, add DNS SPF/DMARC/CAA/DNSSEC, CSP directive parser, cookie flags, forced HTTP→HTTPS probe, extended port exposure, scan diffing); build `/assets` registry + one-click scan + `/check-url` "Save as Org Asset". | Modern TLS 1.2/1.3 sites pass cleanly; private/metadata IPs blocked in unit + integration tests; scans persist and diff in DB. |
| **M3 — Unified Assessment, Evidence Vault, Rules Engine & Auditor Queue** | Build progressive scoping + 6-function auto-saved workspace + plain-English maturity cards + role filtering; build `/evidence` vault (SHA-256, magic-byte check, expiry, multi-control links); implement deterministic `rules.engine.ts` & `risk.engine.ts`; build `/auditor` review queue with strict Separation of Duties. | Contradiction capping (`EVIDENCE_CONFLICT`), `UNVERIFIED_CLAIM`, `STALE_EVIDENCE`, and Separation of Duties verified end-to-end with unit & API tests. |
| **M4 — Gap Reports, POA&M, Carry-Forward & Docs** | Build Current-vs-Target Gap Report (6-function breakdown + executive PDF), auto-generated `/poam` tracker with one-click re-scan verification, next-period carry-forward cloning, and fully synchronized `swagger.yaml` + `/user-manual`. | Finalizing an audit auto-populates POA&M; starting Period 2 clones valid answers & unexpired evidence; docs match 100% of routes. |
| **M5 — Future Work (Post-Core): Per-Org AI Audit Copilot** | Tenant-isolated `/bot` grounded strictly in the active org's assets, findings, evidence metadata, and POA&M gaps; optional AI evidence-triage helper that highlights PDF clauses for auditors without ever auto-scoring. | Strict cross-tenant isolation verified; system remains 100% functional if `DEEPSEEK_API_KEY` is unset. |

---

## 11. Decisions Explicitly Left to the Builder

- Choice of Express validation/logging/test libraries (recommended: `zod`, `vitest` or `jest` + `supertest`, `cookie-parser`, `express-rate-limit`, `helmet`).
- Visual styling tokens and charting library for the 6-function radar/gap chart (e.g., `recharts` or lightweight SVG) matching Assetra's dark purple/cyan theme.
- Exact copy of the NIST CSF 2.0 seed catalog (may start with a focused 30–40 high-impact canonical controls mapped across all 6 NIST CSF 2.0 functions for v1, expandable to all 106 subcategories without schema changes).
- Exact local Docker / `.env.example` layout (note: never run Docker or Git commit commands automatically).
