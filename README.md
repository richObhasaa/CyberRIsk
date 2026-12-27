# Assetra

Assetra is a multi-tenant cybersecurity audit platform built on NIST CSF 2.0. An organization registers its assets, proves it owns its domains, scans them passively, answers the six NIST CSF 2.0 functions with evidence, and has the result reviewed and signed off by an independent auditor. Gaps become tracked remediation items (POA&M).

Everything that decides a score is deterministic code: the scanner, the verification rules and the risk engine. No AI model is involved.

## What is built

- **Organizations and roles.** One role per user per organization: `org_admin`, `security_lead`, `contributor`, `auditor`. Members join through single-use invite links (valid 7 days).
- **Asset registry and domain verification.** Assets with confidentiality, integrity and availability ratings. A domain is verified by publishing a DNS TXT record; only verified domains allow exposed-port checks.
- **Passive scanner.** TLS, HTTPS redirect, security headers, cookies, DNS (SPF, DMARC, CAA) and, for verified domains only, exposed TCP ports. Outbound requests are SSRF-guarded (pinned IPs, no private ranges, manual redirects). A scan proves a control only when it really checked it, and a re-scan of an unreachable site closes nothing.
- **Evidence vault.** Files up to 10 MB (PDF, PNG, JPEG, DOCX, plain text) in a private Supabase Storage bucket, checked by file content, stored with a SHA-256 hash, downloaded through 5-minute signed links.
- **Assessments.** The six NIST CSF 2.0 functions (Govern, Identify, Protect, Detect, Respond, Recover), per-control maturity claims, verification rules that cap unproven claims, NIST SP 800-30 style residual risk, and carry-forward from a finalized audit with a confirmation step.
- **Auditor review.** Review, request revision, finalize. Separation of duties: anyone who created, scoped, edited or submitted an assessment cannot review or finalize it.
- **Gap report and POA&M.** The report exists only after finalization. Remediation items get due dates from finalization (critical 15 days, high 30, medium 90, low 180), owners, a re-scan check, and mandatory written reasons for sign-off and for accepting a risk. Accepted risks are decided again at every audit.
- **Dashboard and user manual** inside the app, and an OpenAPI description of the API in `backend/swagger.yaml`.

## Not built yet

- **AI audit copilot.** Planned as future work (milestone M5): a per-organization, tenant-isolated assistant. Nothing in the current app calls an AI model.
- **Frontend automated tests.** The frontend has none yet; it is checked with `tsc`, ESLint and a production build. The backend has a Vitest suite that runs against an in-memory fake of Supabase, not a live database.

## Architecture

A modular monolith in two packages:

| Package | Stack | Port |
|---|---|---|
| `backend/` | Express 4, TypeScript, Zod, Supabase (Postgres, Auth, Storage) | 4000 |
| `frontend/` | Next.js 16, React 19, Tailwind CSS 4 | 3000 |

The browser only talks to the frontend. Next.js rewrites `/api/*` to the backend, so the session cookies (`assetra_access`, `assetra_refresh`; `HttpOnly`, `SameSite=Lax`, `Secure` in production) are same-site and no token is stored in `localStorage`. The backend uses the Supabase secret key and filters every query by organization; row-level security policies in migration 006 are a second layer.

Backend modules live in `backend/src/modules/` (auth, organizations, assets, scanner, evidence, assessments, poam, reports, frameworks). The rules and risk engines are in `backend/src/engine/`.

> The `package.json` at the repository root is an unrelated leftover. Run every command below inside `backend/` or `frontend/`, never at the root.

## Run it locally

Works the same on Windows (PowerShell), macOS and Linux unless a step says otherwise.

### 1. Requirements

- Node.js 20.9 or newer (22 LTS recommended) with npm
- A Supabase project (free tier is enough)
- Git

### 2. Supabase

1. Create a project at supabase.com.
2. In **Project Settings, API Keys** copy the project URL, the publishable key (`sb_publishable_...`) and the secret key (`sb_secret_...`). Assetra uses these new keys, not the older `anon` and `service_role` keys.
3. Optional for local work: in **Authentication, Providers, Email** turn off "Confirm email", otherwise every new account must click a mail link before signing in.
4. Create the database. In the **SQL Editor** run these files from `backend/supabase/`, in this order, one after the other:

   1. `migrations/001_core_orgs_rbac.sql`
   2. `migrations/002_domains_assets_scans.sql`
   3. `migrations/003_ccf_frameworks.sql`
   4. `migrations/004_evidence_vault.sql`
   5. `migrations/005_assessments_rules_poam.sql`
   6. `migrations/006_rls_and_audit_logs.sql`
   7. `migrations/007_poam_resolution_and_carry_forward.sql`
   8. `seed/001_nist_csf_2_seed.sql` (NIST CSF 2.0 functions, controls and mappings)

   A database that already ran migrations 001 to 006 (milestone M3) only needs 007. The seed can be re-run safely.
5. In **Storage** create a bucket named exactly `evidence-vault` and leave **Public bucket** off. The migrations do not create it. Without it, evidence upload fails.

### 3. Environment variables

The file `.env.example` at the repository root lists them. Copy it to `backend/.env` and fill in your values:

```bash
# macOS / Linux / Git Bash
cp .env.example backend/.env
```

```powershell
# Windows PowerShell
Copy-Item .env.example backend\.env
```

| Variable | Used by | Meaning |
|---|---|---|
| `SUPABASE_URL` | backend | `https://<your-project-ref>.supabase.co` |
| `SUPABASE_PUBLISHABLE_KEY` | backend | `sb_publishable_<placeholder>` |
| `SUPABASE_SECRET_KEY` | backend | `sb_secret_<placeholder>`; server only, never in the frontend |
| `APP_ORIGIN` | backend | Frontend URL for CORS and invite links; default `http://localhost:3000` |
| `PORT` | backend | Default `4000` |
| `NODE_ENV` | backend | `development`, `test` or `production`; production turns on `Secure` cookies |
| `BACKEND_INTERNAL_URL` | frontend | Where Next.js forwards `/api/*`; default `http://localhost:4000`. Put it in `frontend/.env.local` only if your backend is elsewhere |

Never commit a real `.env` file.

### 4. Start the backend (terminal 1)

```bash
cd backend
npm install
npm run dev
```

It prints `Assetra API running on http://localhost:4000`. Check `http://localhost:4000/api/v1/health`: `supabase: "connected"` means the keys and URL work.

### 5. Start the frontend (terminal 2)

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:3000`, choose **Get Started**, create an account, then create your first organization on the dashboard.

To try the whole workflow you need more than one account, because the auditor must be a different person from the people who prepared the assessment. Create the other accounts, then invite them from **Members** with the matching role.

### Rate limits

The browser reaches the API through the Next.js `/api` rewrite, which hides the visitor's address from the backend. Limits are therefore counted per identity: per signed-in session for general requests, per email for sign-in and register, per refresh cookie for refresh, and per organization for scans. A public deployment should also rate limit by client address at its edge (reverse proxy or CDN), because the backend cannot see it.

## Tests and checks

```bash
cd backend
npx vitest run        # unit and route tests (also checks swagger.yaml against the real routes)
npm run lint          # type check, tsc --noEmit
npm run build         # compile to dist/

cd ../frontend
npx tsc --noEmit
npx eslint app
npm run build
```

`backend/tests/m4/docs-parity.test.ts` fails when a route is added, removed or renamed without updating `backend/swagger.yaml`.

## API documentation

`backend/swagger.yaml` describes every route under `/api/v1` with its request and response shapes, required role and error codes. Open it in any OpenAPI viewer (for example paste it into the Swagger Editor).

## Project layout

```
backend/
  src/            Express app (index.ts), modules, engine, middleware, config
  supabase/       migrations/ 001..007 and seed/
  tests/          Vitest suites per milestone (m1 to m4)
  swagger.yaml    OpenAPI description
frontend/
  app/            Next.js pages: dashboard, assets, assessments, evidence, auditor, poam, user-manual
docs/             Design specs and implementation plans
```
