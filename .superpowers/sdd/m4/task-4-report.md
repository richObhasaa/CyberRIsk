# Task 4 report: OpenAPI, user manual, README, landing page

Status: DONE_WITH_CONCERNS (nothing committed; the manual and landing page were not opened in a browser).

## Files

Created
- backend/tests/m4/docs-parity.test.ts (15 tests)
- frontend/app/lib/manualNav.ts (shared contents list for the manual; a "use client" file cannot export data to a server page)

Rewritten
- backend/swagger.yaml (43 paths, 50 operations, OpenAPI 3.0.3, server `/api/v1`)
- frontend/app/user-manual/page.tsx (server component, no more framer-motion or flip cards)
- README.md

Edited
- frontend/app/components/Sidebar.tsx (reads manualNav.ts)
- frontend/app/user-manual/layout.tsx (phone padding, site background colour)
- frontend/app/page.tsx, frontend/app/layouts/BentoGrid.tsx (landing text only)
- backend/package.json, backend/package-lock.json (devDependency `yaml` ^2.8.1; the diff also shows the earlier, already uncommitted removal of `openai`)

Deleted
- frontend/app/components/FillingFormsSection.tsx (its only user was the old manual page)

## Parity test

`createApp()` is built, then `app._router.stack` is walked. Mounted routers are followed and their mount path is rebuilt from the Express 4 regexp and `layer.keys`, so `:orgId` in a mount path is handled. The walker throws if a regexp cannot be rebuilt cleanly. Result: 50 real method+path pairs, compared with the YAML (parsed by `yaml`) in both directions, with `:param` mapped to `{param}`.

Other checks: server URL is `/api/v1`; all 11 route groups present; every `$ref` resolves; every operation has a 2xx response; path parameters declared exactly as used and marked required; `CookieAuth` (`assetra_access`) and `RefreshCookie` (`assetra_refresh`) schemes exist; exactly health, register, login and logout are marked `security: []`; every other operation names a security scheme and a 401; every operation has `x-roles` from a fixed set; no "cyberrisk" (any case) in the spec or README. Extra behavioural check: every documented secured operation, called with no cookie through supertest, really answers 401 `UNAUTHORIZED`.

Red first: against the old CyberRisk swagger.yaml the suite failed 12 of 15 (45 routes missing from the spec, server URL `/api`, legacy brand, README brand). Green after the rewrite: 15/15.

Proof that drift is caught, by editing the real file and restoring it from a backup (byte-identical, `cmp` clean):
- Removing the `/orgs/{orgId}/poam/generate` path: "routes missing from swagger.yaml: expected [ 'POST /orgs/{orgId}/poam/generate' ] to deeply equal []".
- Adding a fake `GET /orgs/{orgId}/fake-report`: "swagger.yaml operations without a route: expected [ 'GET /orgs/{orgId}/fake-report' ] to deeply equal []"; the 401 check also failed ("expected 404 to be 401").
- The suite also holds three in-test drift cases (removed path, fake path, renamed parameter `{poamId}` to `{id}`) that assert both lists of differences.

## Final runs (all exit 0)

- backend: `npx vitest run` 14 files, 314/314 tests; `npm run lint` 0; `npm run build` 0
- frontend: `npx tsc --noEmit` 0; `npx eslint` on the changed paths 0 errors (2 warnings in page.tsx, see below); `npm run build` 0
- `grep -ri cyberrisk` over frontend/app, backend/src, backend/swagger.yaml, README.md: no match

## Landing page claims changed (text only)

page.tsx
1. Top section "AI-Powered Threat Detection / Real-Time Intelligence" became "Evidence-Driven Security Audits / Built on NIST CSF 2.0" (no AI, nothing real-time).
2. Card "AI-Driven Security Chatbot" (removed feature) became "Evidence Vault".
3. Card "NIST-CSF Compliance": "fine-tuned LLMs audit your report" became fixed rules checking claims against evidence and scans.
4. Card "URL Scanner": "fine-tuned LLMs audit your URL" became passive TLS, headers, cookies, DNS checks, ports only on verified domains.
5. Row "AI-Powered Threat Detection ... advanced AI engine ... continuously scans ... instant alerts" became "Evidence-Backed Findings" (on-demand scans, proof needed, remediation items); image alt text updated.
6. Row "Unified Security Command": "Integrate with your existing cloud infrastructure and on-premise servers" (no integrations exist) became a description of the one dashboard and the four roles.

BentoGrid.tsx (rendered on the landing page)
7. "Real-time Monitoring ... sub-second latency" became "On-Demand Scanning".
8. "AI Analytics ... Predictive modeling" became "Risk Scoring".
9. "Secure Vault ... Military-grade encryption" became "private bucket, short-lived links" (no encryption claim is made by the code).
10. "Global Compliance ... Automatic alignment with regional regulations" became "NIST CSF 2.0".
11. Heading "Precision Intelligence / state-of-the-art infrastructure" became "Built for Auditors / deterministic checks and a clear trail".

Left as is, judged not code claims: the typewriter phrases, "Ready to Secure Your Future? / Join the Elite" marketing copy.

## Statements checked against code (manual, README, spec)

Cookie names, lifetimes (1 h and 7 d), HttpOnly, SameSite=Lax, Secure only in production, Bearer fallback in `requireAuth`; invites 7 days and never e-mailed; due dates 15/30/90/180 from finalization; accepted risks re-decided each audit (an earlier audit's accepted or remediated item does not suppress a new one); auditor sign-off needs a note of 15 or more characters, accept risk needs 15 or more, override reason 15 or more, rejection note 5 or more, finalize summary 10 or more; carried-over answers block submit until confirmed or changed; report only after finalization (409 `ASSESSMENT_NOT_FINALIZED`); evidence lock rules; members visible with name and e-mail to every member; verification flags and the 2.5 and 2.0 caps; run order 001 to 007 then seed; bucket `evidence-vault` is not created by any migration, so the README says to create it private. UI names (buttons, menus, field labels) were taken from the page sources.

## Concerns and things I did not fix

1. Spec contradiction: the brief names 401, 403, 409, 422 as the error codes. The code also returns 400, 404, 410, 413, 429 and 504; all are documented (per operation, in descriptions and shared responses).
2. Dead code: `backend/src/routes/test.ts` (echo and simulated-error endpoints) is not mounted anywhere and is not documented.
3. Evidence verification (`PATCH .../evidence/{id}/verify`, auditor only) has no separation-of-duties check and no link to a submitted assessment; an auditor who prepared an assessment can still verify its evidence. Documented as-is.
4. `POST .../domains/{id}/verify` (DNS lookup) and `POST .../poam/{id}/reverify` (runs a full scan) are not under the 10-per-minute scan limiter; only the global 300 per 15 minutes applies.
5. Members list returns e-mail and name to every role (ruling R10); the manual and API description say so.
6. `GET /auditor/queue` and `GET /frameworks` need only a login (no organization), by design; the queue is empty for non-auditors.
7. `POST /auth/register` returns the provider's message in `REGISTER_FAILED` (may reveal that an e-mail exists). Not changed.
8. On a phone (<768 px) the top menu is hidden and below 640 px the organization selector in the top bar is hidden (Navbar). The manual says so and points to the dashboard. Not changed.
9. FlipFeatureCard.tsx is no longer used by any page (its eslint errors predate this task). I left the file.
10. app/page.tsx still carries two unused-import warnings (Navbar, StatsSection) from before; I changed text only.
11. The root package.json (name `cyber-risk-frontend`) is untouched; the README tells developers to run commands in backend/ and frontend/ only.
12. `npm install --save-dev yaml` ran in backend/. The diff of backend/package.json also shows `openai` removed, which was already pending from an earlier task. No package was uninstalled by me.
13. Not browser-tested: the manual's phone layout (details-based contents list, wrapping text, no wide tables) is by construction, not by screenshot.
