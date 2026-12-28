# Assetra Frontend Redesign Implementation Plan (Phase 1)

> **For agentic workers:** REQUIRED SUB-SKILL: Use `subagent-driven-development` (recommended) or inline execution to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild Assetra's public landing page (`/`), unify the brand wordmark and typography across all surfaces, replace the heavy WebGL `Plasma` hero with a zero-JS CSS Atmospheric Horizon backdrop, and split navigation into a clean public marketing header/footer plus a fixed left `AppSidebar` for the logged-in workbench.

**Architecture:** Introduce a single `<AssetraLogo />`, CSS custom properties + three self-hosted Google fonts (`Plus Jakarta Sans`, `Inter`, `JetBrains Mono`) in `layout.tsx` and `globals.css`, and a pathname-aware `<AppShell />` nested inside `<BackendStartupGate>` and `<OrgProvider>`. Delete all legacy landing/pill-navbar code and unused `ogl`, `framer-motion`, and `motion` packages, then tighten CSP `img-src` by removing `https://images.unsplash.com`.

**Tech Stack:** Next.js 16.5.3 (App Router), React 19, TypeScript 5, Tailwind CSS 4, `lucide-react`, `next/font/google`.

**Spec:** `docs/superpowers/specs/2026-12-27-frontend-redesign-design.md`

## Global Constraints

- Never run `git commit`, `git push`, or `docker` commands automatically; leave changes uncommitted for the user.
- Keep `BackendStartupGate` outside `OrgProvider` and `AppShell` in `frontend/app/layout.tsx`.
- Keep `/check-url` and `/check-url/*` auth-gated (`<ProtectedRoute>`) inside the workbench shell; never link it as an anonymous public CTA from `MarketingHeader` or `/`.
- Palette values are pinned verbatim: `--bg-canvas: #020403`, `--bg-surface: #090c12`, `--bg-surface-raised: #10141f`, `--brand-lavender: #B19EEF`, `--brand-indigo: #3d0be0`, `--text-primary: #F3F4F6`, `--border-subtle: rgba(255, 255, 255, 0.08)`, `--border-strong: rgba(255, 255, 255, 0.16)`.
- Hero `ProofPreviewCard` must match real backend rules: `CTRL-ENC-TRANSIT · Protect`, `Claimed: 4.0`, `Effective: 2.00`, `EVIDENCE_CONFLICT` (Rule R4), `NO_HTTPS_REDIRECT` (`High`, High-CIA asset `portal.acme.com`).
- No emoji icons, no stock Unsplash images, no `Typewriter`, no `GradientText`, no WebGL (`ogl`), no ALL-CAPS tracked eyebrows above headings, no AI attribution anywhere.
- Every task ends with `npx tsc --noEmit` (and `npm run build` on the final integration task) exiting `0` in `frontend/`.

## Review Focus

1. **Nested route active-state matching in `AppSidebar`**: Visiting `/assessments/123/report` or `/auditor/123` must highlight `Assessments` / `Auditor Queue` without falsely lighting up `Dashboard` (`/`).
2. **Mobile workbench drawer scroll lock & focus**: Opening the mobile `AppSidebar` drawer (`< 1024px`) must close cleanly on route change, backdrop click, or `Escape`, and must not trap or overlap the `ChangePasswordModal`.
3. **Unauthenticated direct visit to workbench routes**: When signed out on `/dashboard` (briefly before `ProtectedRoute` redirects to `/auth`), `AppSidebar` must not crash on `activeOrg === null` or `user === null`.
4. **`/user-manual` internal sidebar coexistence**: `/user-manual` already renders its own topic `Sidebar.tsx`; it must stay under the **Public Marketing Shell** (`MarketingHeader` + `Footer`), never double-wrapped inside `AppSidebar`.
5. **Reduced motion & zero CSP violations**: `HeroBackdrop` animation must stop under `prefers-reduced-motion: reduce`, its inline SVG noise data URI must pass `img-src 'self' data: blob:`, and removing `https://images.unsplash.com` from `next.config.ts` must leave zero broken images on `/`.

---

### Task 1: Design Tokens, Typography & Unified `<AssetraLogo />`

**Files:**
- Create: `frontend/app/components/AssetraLogo.tsx`
- Modify: `frontend/app/globals.css`
- Modify: `frontend/app/layout.tsx`

**Interfaces:**
- Produces:
  - `AssetraLogo({ size?: "sm" | "md" | "lg", showWordmark?: boolean, href?: string, className?: string })` in `frontend/app/components/AssetraLogo.tsx`
  - CSS variables (`--font-display`, `--font-sans`, `--font-mono`, `--bg-canvas`, `--bg-surface`, `--bg-surface-raised`, `--brand-lavender`, `--brand-indigo`, `--text-primary`, `--border-subtle`, `--border-strong`) and `@theme inline` utility bindings (`font-display`, `font-sans`, `font-mono`) in `frontend/app/globals.css`

- [ ] **Step 1: Create `frontend/app/components/AssetraLogo.tsx`**

Implement `AssetraLogo` with a custom 24×24 geometric shield/aperture SVG emblem (`#B19EEF` stroke + subtle `#3d0be0` inner fill) and sentence-case `Assetra` wordmark in `font-display font-bold tracking-[-0.02em] text-white` (no `GradientText`, no ALL-CAPS). Support `size`: `"sm"` (20px mark, `text-sm`), `"md"` (24px mark, `text-base`), `"lg"` (28px mark, `text-lg`). When `href` is passed, wrap in Next.js `<Link>`; otherwise render a `<span>`.

- [ ] **Step 2: Update `frontend/app/globals.css`**

Define the 6 core color variables and border variables in `:root`, bind Tailwind v4 `@theme inline` (`--font-display: var(--font-plus-jakarta), sans-serif;`, `--font-sans: var(--font-inter), sans-serif;`, `--font-mono: var(--font-jetbrains-mono), monospace;`), add the `@keyframes heroDrift` animation + `@media (prefers-reduced-motion: reduce)` override for `.hero-silk-drift`, update scrollbar thumb from legacy `#1e3a5f` to `rgba(177, 158, 239, 0.35)`, and remove the unused legacy `.glass-card`, `.backface-hidden`, and `.rotate-y-180` classes.

- [ ] **Step 3: Load self-hosted fonts in `frontend/app/layout.tsx`**

Import `Plus_Jakarta_Sans` (`weights: ["600", "700"]`, variable `--font-plus-jakarta`), `Inter` (`variable: "--font-inter"`), and `JetBrains_Mono` (`weights: ["400", "500"]`, variable `--font-jetbrains-mono`) from `next/font/google`, and attach all three `.variable` classes to `<html>` (keeping `font-sans antialiased bg-[#020403] text-[#F3F4F6]` on `<body>`). Leave `NavbarWrapper` temporarily intact until Task 2 wires `AppShell`.

- [ ] **Step 4: Type-check**

Run: `Push-Location frontend; npx tsc --noEmit; Pop-Location`  
Expected: exit 0 with zero TypeScript errors.

---

### Task 2: Split Navigation Shell (`MarketingHeader`, `Footer`, `AppSidebar`, `AppShell`)

**Files:**
- Create: `frontend/app/components/MarketingHeader.tsx`
- Create: `frontend/app/components/Footer.tsx`
- Create: `frontend/app/components/AppSidebar.tsx`
- Create: `frontend/app/components/AppShell.tsx`
- Modify: `frontend/app/layout.tsx`
- Delete: `frontend/app/components/Navbar.tsx`, `frontend/app/components/NavbarWrapper.tsx`, `frontend/app/context/NavbarContext.tsx`

**Interfaces:**
- Consumes: `AssetraLogo` (Task 1), `useOrg()` (`frontend/app/context/OrgContext.tsx`), `ChangePasswordModal` (`frontend/app/components/ChangePasswordModal.tsx`)
- Produces:
  - `AppShell({ children }: { children: React.ReactNode })` in `frontend/app/components/AppShell.tsx`
  - `isPublicRoute(pathname: string): boolean` exported helper (returns `true` for `/`, `/auth`, `/auth/*`, `/logout`, `/invites/*`, `/user-manual`, `/user-manual/*`; `false` for all workbench routes including `/dashboard`, `/assets`, `/assessments/*`, `/evidence`, `/poam`, `/auditor/*`, `/org/*`, `/check-url/*`)

- [ ] **Step 1: Create `frontend/app/components/MarketingHeader.tsx`**

Full-width sticky `h-16` header (`border-b border-white/[0.08] bg-[#020403]/85 backdrop-blur-xl`). Left: `<AssetraLogo size="md" href="/" />`. Center (`md:flex`): `Workflow` (`/#workflow`), `Capabilities` (`/#capabilities`), `Roles` (`/#roles`), `Manual` (`/user-manual`). Right: when signed out, `Sign in` (`/auth#login`) + primary `Start an audit` (`/auth#register`); when signed in, `Open workspace` (`/dashboard`) + `Sign out` (`/logout`). Mobile (`md:hidden`): accessible `Menu`/`X` toggle opening a clean dropdown panel with the same links (auto-closes on route change and `Escape`).

- [ ] **Step 2: Create `frontend/app/components/Footer.tsx`**

4-column responsive footer (`border-t border-white/[0.08] bg-[#05070b]`):
1. `<AssetraLogo size="sm" href="/" />` + `"Deterministic cybersecurity risk and NIST CSF 2.0 audit platform."`
2. **Product:** Workflow (`/#workflow`), Capabilities (`/#capabilities`), Roles (`/#roles`), Sign In (`/auth#login`).
3. **Resources:** User Manual (`/user-manual`), Create Account (`/auth#register`).
4. **Security model:** Plain-text factual summary (`NIST CSF 2.0 · NIST SP 800-30 residual risk · SHA-256 evidence integrity · Role-based separation of duties`).
Bottom bar with copyright line (`© {year} Assetra`).

- [ ] **Step 3: Create `frontend/app/components/AppSidebar.tsx`**

Fixed `w-60` left sidebar on `lg+` (`bg-[#07090e] border-r border-white/[0.08]`) + sticky `h-14` mobile top bar (with `<AssetraLogo size="sm" />`, active org name, and hamburger button with `aria-expanded`, `aria-label="Open navigation menu"`, `data-testid="mobile-menu-button"`) + slide-over left drawer on `< lg` (`data-testid="app-sidebar"`, `data-testid="mobile-sidebar-drawer"`).
- Top: `<AssetraLogo size="sm" href="/dashboard" />` + Organization Switcher (`<select>` when `orgs.length > 1`, label when 1, subtle fallback when `activeOrg === null`) + Role badge.
- Grouped nav links with Lucide icons and active left `2px` `#B19EEF` bar (using exact match for `/dashboard` and prefix match `pathname === href || pathname.startsWith(href + "/")` for nested routes like `/assessments/*` and `/auditor/*`):
  - **Workspace:** Dashboard (`/dashboard`), Assets (`/assets`), Assessments (`/assessments`), Evidence (`/evidence`), POA&M (`/poam`)
  - **Review** (shown when `role === "auditor" || orgs.some(o => o.role === "auditor")`): Auditor Queue (`/auditor`)
  - **Tools:** Quick Scan (`/check-url`), User Manual (`/user-manual`)
  - **Organization** (shown when `role` is `org_admin`, `security_lead`, or `auditor`): Members (`/org/members`, `org_admin` only), Audit Log (`/org/audit-log`, `org_admin | security_lead | auditor`)
- Bottom pinned account block: signed-in email (`user?.email`), `Change password` button (opens `<ChangePasswordModal />` rendered outside the drawer transform container), and `Sign out` (`/logout`).
- Close mobile drawer on route change, backdrop click, or `Escape`.

- [ ] **Step 4: Create `frontend/app/components/AppShell.tsx` and wire into `frontend/app/layout.tsx`**

Implement `isPublicRoute(pathname)` and `AppShell`:
- Public route → `<MarketingHeader />` + `<main className="flex-1">{children}</main>` + `<Footer />` in a `min-h-screen flex flex-col bg-[#020403]`.
- Workbench route → `<AppSidebar />` + `<main className="min-h-screen lg:pl-60 bg-[#020403]">{children}</main>`.
Update `frontend/app/layout.tsx` to replace `<NavbarProvider><NavbarWrapper />{children}</NavbarProvider>` with `<AppShell>{children}</AppShell>` (still inside `<BackendStartupGate><OrgProvider>...</OrgProvider></BackendStartupGate>`).

- [ ] **Step 5: Delete replaced navbar files and verify TypeScript**

Delete `frontend/app/components/Navbar.tsx`, `frontend/app/components/NavbarWrapper.tsx`, and `frontend/app/context/NavbarContext.tsx`.  
Run: `Push-Location frontend; npx tsc --noEmit; Pop-Location`  
Expected: exit 0 with zero broken imports.

---

### Task 3: CSS Atmospheric Horizon & Public Landing Page (`/`) Rewrite

**Files:**
- Create: `frontend/app/components/HeroBackdrop.tsx`
- Create: `frontend/app/components/landing/ProofPreviewCard.tsx`
- Create: `frontend/app/components/landing/WorkflowSteps.tsx`
- Create: `frontend/app/components/landing/ProductShowcase.tsx`
- Create: `frontend/app/components/landing/RolesGrid.tsx`
- Modify: `frontend/app/page.tsx`
- Modify: `frontend/next.config.ts`
- Modify: `frontend/package.json` & `frontend/package-lock.json` (uninstall `ogl`, `framer-motion`, `motion`)
- Delete: `frontend/app/components/landingBackground.tsx`, `Typewriter.tsx`, `gradientText.tsx`, `FlipFeatureCard.tsx`, `Section.tsx`, `frontend/app/layouts/BentoGrid.tsx`, `ContentSection.tsx`, `FeatureSection.tsx`, `ListLayout.tsx`, `RowLayout.tsx`, `StatsSection.tsx`

**Interfaces:**
- Consumes: CSS variables & `.hero-silk-drift` from `globals.css` (Task 1), `MarketingHeader` & `Footer` from `AppShell` (Task 2)
- Produces: Static prerenderable `/` page with section anchors `#workflow`, `#capabilities`, `#roles` matching `MarketingHeader` and `Footer` links

- [ ] **Step 1: Create `frontend/app/components/HeroBackdrop.tsx`**

Pure CSS + inline SVG noise (`data:image/svg+xml,...`) atmospheric horizon rising from the bottom edge using `#3d0be0` (34%), `#6f3be8` (24%), and `#B19EEF` (28%) framed by `#020403` side vignettes and one `.hero-silk-drift` animated layer. `aria-hidden="true"`, `pointer-events-none`. Zero WebGL, zero client hooks.

- [ ] **Step 2: Create the 4 landing section components**

- `ProofPreviewCard.tsx`: Realistic deterministic UI preview card showing:
  - Header: `CTRL-ENC-TRANSIT` (`font-mono`), `Protect` function badge, `EVIDENCE_CONFLICT` red flag pill, `Rule R4` mono tag.
  - Maturity row: `Claimed 4.0` vs `Effective 2.00` (amber highlight showing cap).
  - Triggering scan evidence row: `NO_HTTPS_REDIRECT` · `High` severity · `portal.acme.com` (`High-CIA asset`).
  - Footer status: `Auditor review required before finalization`.
- `WorkflowSteps.tsx` (`id="workflow"`): Numbered 4-stage audit loop (`01` Register & verify assets via DNS TXT → `02` Run passive scans & collect SHA-256 evidence → `03` Assess 6 NIST CSF 2.0 functions with deterministic rules → `04` Independent auditor sign-off, frozen gap report & POA&M).
- `ProductShowcase.tsx` (`id="capabilities"`): Two alternating UI artifact panels built purely in HTML/Tailwind (zero stock photos):
  - Panel A: Verification Rules & Separation of Duties (showing R1–R5 deterministic cap summary + historical `assessment_editors` SoD lock).
  - Panel B: Frozen Gap Report & Live POA&M Remediation Tracker snapshot (showing 6-function current vs target maturity bars + live overdue/re-scan verified item).
- `RolesGrid.tsx` (`id="roles"`): 4-column role boundary breakdown (`Org Admin`, `Security Lead`, `Contributor`, `Auditor`) naming exact concrete actions allowed and blocked for each role.

- [ ] **Step 3: Rewrite `frontend/app/page.tsx`**

Server component (no `"use client"` needed unless interactive state is added) composing:
1. Hero (`min-h-[82vh]`, `<HeroBackdrop />`, left-aligned `Plus Jakarta Sans` headline `"Prove your security posture. Do not just claim it."`, 1-sentence NIST CSF 2.0 value proposition, CTAs `Start an audit` → `/auth#register` and `Read the manual` → `/user-manual`, right column `<ProofPreviewCard />`).
2. `<WorkflowSteps />`
3. `<ProductShowcase />`
4. `<RolesGrid />`
5. Closing CTA band (`"Run your first NIST CSF 2.0 assessment"` + `Create an account` → `/auth#register` and `Sign in` → `/auth#login`).

- [ ] **Step 4: Delete legacy landing files, uninstall unused packages & tighten CSP**

- Verify zero remaining imports of the 11 legacy files listed above, then delete them.
- In `frontend/`, run `npm uninstall ogl framer-motion motion`.
- In `frontend/next.config.ts`, update `img-src` back to `"img-src 'self' data: blob:"` (removing `https://images.unsplash.com`).
- Run `Push-Location frontend; npx tsc --noEmit; Pop-Location`. Expected: exit 0.

---

### Task 4: Unify Brand Mark on Auth & Startup Gate + Normalize Inner Workbench Pages

**Files:**
- Modify: `frontend/app/auth/page.tsx`
- Modify: `frontend/app/auth/reset-password/page.tsx`
- Modify: `frontend/app/components/BackendStartupGate.tsx`
- Modify (padding & heading token normalization only — no logic changes):
  - `frontend/app/dashboard/page.tsx`
  - `frontend/app/assets/page.tsx`
  - `frontend/app/assessments/page.tsx`
  - `frontend/app/assessments/[id]/page.tsx`
  - `frontend/app/assessments/[id]/report/page.tsx`
  - `frontend/app/evidence/page.tsx`
  - `frontend/app/poam/page.tsx`
  - `frontend/app/auditor/page.tsx`
  - `frontend/app/auditor/[assessmentId]/page.tsx`
  - `frontend/app/org/members/page.tsx`
  - `frontend/app/org/audit-log/page.tsx`
  - `frontend/app/check-url/page.tsx`
  - `frontend/app/check-url/result/page.tsx`
  - `frontend/app/check-url/result/resultUi.tsx`

**Interfaces:**
- Consumes: `AssetraLogo` (Task 1), `AppShell` sidebar offset `lg:pl-60` (Task 2)

- [ ] **Step 1: Unify `<AssetraLogo />` on Auth & Startup Gate**

Replace the ad-hoc `Shield` + uppercase `ASSETRA` brand headers in `auth/page.tsx`, `auth/reset-password/page.tsx`, and `BackendStartupGate.tsx` with `<AssetraLogo size="md" />` (keeping `/auth`'s horizon glow intact and replacing `pt-28` on `/auth` & `/auth/reset-password` with `pt-16 pb-16` since `MarketingHeader` is sticky `h-16`, not overlapping).

- [ ] **Step 2: Normalize workbench outer padding & remove decorative bottom purple washes**

Across all 14 workbench page files listed above:
- Change top-level container `pt-24` / `pt-28` / `pt-32` (meant for the old floating pill navbar) to `pt-6 lg:pt-8` (preserving horizontal `px-4 sm:px-6 lg:px-8` and bottom `pb-16` / `pb-20`).
- Remove redundant bottom decorative `bg-gradient-to-t from-[#B19EEF]/15 to-transparent` divs on inner workbench pages.
- Apply `font-display` on top-level `<h1>` page titles so display typography is unified across the entire app.

- [ ] **Step 3: Run full frontend type-check and production build**

Run: `Push-Location frontend; npx tsc --noEmit; npm run build; Pop-Location`  
Expected: exit 0; all 17 routes compile cleanly and `/` prerenders as static (`○`).

---

### Task 5: Live Runtime & Header Verification (Phase 1 Gate)

**Files:**
- Read-only verification against `frontend/.next` production build

- [ ] **Step 1: Verify live HTTP response, CSP header, and zero legacy traces**

Boot `next start -p 4199` temporarily in `frontend/` and verify:
- `/` returns HTTP 200 with `Content-Security-Policy` containing `img-src 'self' data: blob:` (no `images.unsplash.com`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, and no `X-Powered-By`.
- `package.json` contains none of `ogl`, `framer-motion`, or `motion`.
- `npm audit --omit=dev` in `frontend/` reports 0 vulnerabilities.
