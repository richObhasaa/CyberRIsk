# Assetra Frontend Redesign — Design Spec

**Date:** 2026-12-27  
**Branch:** `feat/design-rework`  
**Status:** Draft (pending user approval)

## 1. Intent & Why

Assetra's backend and audit workflows (M1–M4 plus all High and Medium security remediation) are merged to `main`, but the public landing page (`/`) and shared chrome still read like a generated prototype:

- `/` opens with a heavy 60-step WebGL raymarcher (`Plasma` via `ogl`), a cycling `Typewriter`, animated `GradientText`, three hover-expanding emoji cards (`🔒`, `☁️`, `📜`), stock Unsplash matrix photos, a half-empty `BentoGrid`, and vague copy ("Join the Elite", "navigate the complex security landscape"). It fails to explain what Assetra actually does.
- There is no footer anywhere on the site.
- `Navbar.tsx` is a cramped floating pill trying to hold both public marketing navigation and up to 10 logged-in links plus the organization switcher, password button, and logout.
- The "Assetra" logo and typography are inconsistent across `/`, `Navbar`, `/auth`, and `BackendStartupGate`.

**What works today and stays as our visual anchor:** The restrained dark aesthetic on `/auth` — a near-black canvas (`#020403`) with a quiet bottom-horizon lavender glow (`#B19EEF`) framed by dark edge vignettes. The redesign extends that restrained purple identity across the entire product while stripping away AI clichés.

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- Explain Assetra in 5 seconds on `/` using concrete, deterministic product previews instead of buzzwords or stock photos.
- Replace the heavy WebGL `Plasma` shader (`ogl`) with a zero-JS CSS Atmospheric Horizon + Soft Silk Drift backdrop that keeps the deep-indigo/lavender atmosphere without GPU fan spin or Playwright WebGL flake.
- Unify the Assetra brand mark (`<AssetraLogo />`) and typography (`Plus Jakarta Sans` + `Inter` + `JetBrains Mono`) across all public and authenticated surfaces.
- Introduce a **Split Shell**: a clean marketing header + structured footer for public pages, and a fixed left `AppSidebar` (240px desktop, drawer on mobile) for the logged-in workbench.
- Remove unused legacy landing components and tighten CSP by dropping `https://images.unsplash.com` once stock images are removed.

### Non-Goals
- Rewriting backend APIs, assessment business logic, rules engine, or PDF export internals (including `/check-url`, which remains authenticated and org-scoped by security design).
- Adding light mode / theme switching (Assetra remains dark-first in this phase).
- Redesigning the internal UI or data logic of individual workbench pages (`/assessments/[id]`, `/auditor/[assessmentId]`, `/poam`, `/evidence`, `/assets`) beyond adapting their outer padding/shell container to sit cleanly inside `AppSidebar` and inheriting the updated type/token system. *(Note: mechanical React 19 ESLint hook fixes across workbench files are scoped explicitly to the companion CI & E2E spec, preserving exact runtime behavior.)*

### Anti-Goals (Failure Conditions)
- Looking like generic AI SaaS: no emoji feature icons, no glowing neon card borders everywhere, no stock Unsplash cyber/matrix photography, no ALL-CAPS tracked eyebrows above every heading, no empty decorative bento boxes, no `"→"` suffixes glued to every button, and no vague marketing filler.
- Leaving `ogl` installed or keeping any WebGL loop on `/`.
- Breaking `BackendStartupGate`, `OrgProvider`, or any existing route URL.

## 3. Approaches Considered

| Approach | Summary | Tradeoff | Decision |
|---|---|---|---|
| **A. Split Shell + CSS Atmospheric Horizon + Technical Grotesk** | Public marketing header + footer on public routes; fixed 240px left `AppSidebar` on logged-in workbench routes; zero-JS CSS horizon backdrop; `Plus Jakarta Sans` + `Inter` + `JetBrains Mono`; real UI product previews on `/`. | Touches shell layout and top padding on logged-in pages, so requires adjusting page container padding across inner routes. | **Selected** — solves the cramped 10-link navbar properly for a multi-view GRC workbench, removes `ogl`, and makes `/` immediately credible. |
| **B. Single Reworked Top Bar + 2D Canvas Ribbons** | Docked 56px top bar everywhere with dropdown menus for secondary org links; lightweight 2D canvas ribbons on `/`. | Smaller layout diff on inner pages, but horizontal nav still fights dense GRC screens and canvas animation adds runtime JS/CI variance. | Rejected — user chose CSS Horizon + moving dashboard navbar links into a sidebar. |
| **C. Editorial Serif Marketing + Unchanged App Shell** | `Instrument Serif` display on `/` only, leaving logged-in pill navbar untouched. | Fastest change, but leaves the navbar cramped and creates a visual split between public and logged-in surfaces. | Rejected — user selected the sharper technical grotesk pairing and sidebar shell. |

## 4. Compact Design Token System (Pass 1)

### Color Palette (6 Named Core Values)
Define CSS custom properties in `frontend/app/globals.css` (`:root`):

| Token | Hex | Role |
|---|---|---|
| `--bg-canvas` | `#020403` | Primary page background across public and app shells |
| `--bg-surface` | `#090c12` | Elevated panels, sidebar, drawers, proof frames |
| `--bg-surface-raised` | `#10141f` | Interactive controls, table headers, active nav items |
| `--brand-lavender` | `#B19EEF` | Primary brand accent: active sidebar indicator, focus rings, key highlights, horizon rim |
| `--brand-indigo` | `#3d0be0` | Deep atmospheric base strictly for the CSS hero horizon core (with `#6f3be8` mid-stop) |
| `--text-primary` | `#F3F4F6` | Primary text; secondary body uses `#9CA3AF`, muted metadata uses `#6B7280` |

Borders use quiet structural hairlines: `--border-subtle: rgba(255, 255, 255, 0.08)` and `--border-strong: rgba(255, 255, 255, 0.16)`. Semantic colors (emerald verified/low, amber pending/medium, orange high, red conflict/critical, sky informational) appear **only** on real compliance states, never as decorative gradients.

### Typography (Self-Hosted via `next/font/google` in `frontend/app/layout.tsx`)
- **Display & Brand (`--font-display`):** `Plus Jakarta Sans` (`600`, `700`). Used for `<AssetraLogo />`, hero H1 (`clamp(2.25rem, 4.5vw, 3.75rem)`, `-0.03em` tracking, `1.08` line-height), and section H2s (`1.75rem–2.25rem`, `-0.02em` tracking).
- **UI & Body (`--font-sans`):** `Inter` (`400`, `500`, `600`). Used for all paragraphs (`<= 68ch` measure on `/`), tables, forms, sidebar items, and modals.
- **Technical Data (`--font-mono`):** `JetBrains Mono` (`400`, `500`). Used strictly for machine/audit identifiers: control codes (`CTRL-ENC-TRANSIT`), maturity/risk numbers (`2.50 / 5`), SHA-256 digests, dates, and IP addresses.

### Unified Brand Mark (`frontend/app/components/AssetraLogo.tsx`)
- Single reusable component with props: `size?: "sm" | "md" | "lg"`, `showWordmark?: boolean` (default `true`), `href?: string`.
- Custom geometric SVG emblem (24×24 viewBox): clean faceted shield/aperture mark using `#B19EEF` stroke + subtle `#3d0be0` inner fill — replaces generic Lucide `Shield` icon as the brand mark.
- Wordmark: `Assetra` in `Plus Jakarta Sans`, `font-bold`, `tracking-[-0.02em]`, sentence case (`Assetra`, never ALL-CAPS `ASSETRA`), solid crisp white (`#FFFFFF`) — no animated `GradientText`.
- Used everywhere: `MarketingHeader`, `AppSidebar`, `/auth`, `/auth/reset-password`, `BackendStartupGate`, and `Footer`.

### Hero Background (`frontend/app/components/HeroBackdrop.tsx`)
- Replaces `landingBackground.tsx` (`Plasma`) and allows uninstalling `ogl` from `frontend/package.json`.
- Pure CSS + inline SVG `<feTurbulence>` noise overlay (data URI, allowed by `img-src 'self' data: blob:`):
  - Base `#020403` canvas.
  - Bottom-anchored layered radial gradients: deep `#3d0be0` at 34% opacity, mid `#6f3be8` at 24%, rim `#B19EEF` at 28%, fading smoothly to transparent by 65% height — echoing `/auth`'s horizon glow.
  - Left and right `#020403` edge vignettes so the glow feels anchored and moody rather than washing out the whole viewport.
  - One subtle GPU-composited `transform: translate3d(...) scale(...)` CSS drift over `22s ease-in-out infinite alternate`, disabled under `@media (prefers-reduced-motion: reduce)`.

## 5. Pass-2 Self-Critique (Anti-AI-Slop Check)

Reviewing the Pass-1 plan against generic AI design tells:
- **Cut:** Animated `GradientText` on the brand name, cycling `Typewriter` headline, 3 hover-expanding emoji blocks, stock Unsplash matrix photos, `BentoGrid` with empty cyan gradient div, `"Join the Elite"` copy, and repeating bottom purple washes on every inner page.
- **Cut:** ALL-CAPS tracked-out eyebrows above every section heading — use plain sentence-case headings and let spacing and typography establish hierarchy.
- **Where boldness lives:** Spent in **one** place on `/` — the CSS Atmospheric Horizon rising behind a sharp, realistic deterministic rule-conflict card (`Claimed 4.0 → Effective 2.00`, matching real Rule R4) in the hero. Everything below stays quiet, high-contrast, and scannable.
- **Numbering discipline:** Numbered steps (`01`–`04`) appear **only** in the 4-stage audit workflow section, because an audit genuinely runs in that sequence.

## 6. Layout Architecture & Wireframes

### A. Split Shell (`frontend/app/components/AppShell.tsx`)

Replaces `NavbarWrapper.tsx` + `NavbarContext.tsx` inside `frontend/app/layout.tsx` (still nested **inside** `<BackendStartupGate>` and `<OrgProvider>`):

- **Route classification:**
  - **Public Marketing Shell** (`MarketingHeader` + `<main>` + `Footer`):
    - `/`, `/auth`, `/auth/reset-password`, `/logout`, `/invites/*`, `/user-manual`
  - **Authenticated Workbench Shell** (`AppSidebar` + `<main>`):
    - `/dashboard`, `/assets`, `/assessments`, `/assessments/*`, `/evidence`, `/poam`, `/auditor`, `/auditor/*`, `/org/*`, `/check-url`, `/check-url/*`
    - Note: `/check-url` stays wrapped in `<ProtectedRoute>` and org-scoped on the backend (per existing SSRF/abuse design), so it belongs exclusively to the authenticated workbench shell and is not linked as an anonymous CTA from `MarketingHeader`.
    - `/user-manual` keeps its own internal topic `Sidebar.tsx` under `MarketingHeader` + `Footer` (so docs stay readable with full width whether signed in or out).

```text
PUBLIC ROUTES (/, /user-manual, /auth)           AUTHENTICATED WORKBENCH (/dashboard, /assets, ...)
+-------------------------------------------+    +--------------+-----------------------------------+
| [Logo] Assetra   Scan  Manual  [Sign In]  |    | [Logo]Assetra|                                   |
|                                [Start]    |    | [Org Switch] |  Page Header & Actions            |
+-------------------------------------------+    | [Role Badge] |                                   |
|                                           |    |--------------|  Main Workspace Content           |
|              Page Content                 |    | WORKSPACE    |  (max-w-7xl, px-6 py-8,           |
|                                           |    |  Dashboard   |   no pt-28 floating-nav hack)     |
|                                           |    |  Assets      |                                   |
+-------------------------------------------+    |  Assessments |                                   |
| [Logo] Assetra   Product | Docs | Policy  |    |  Evidence    |                                   |
| Footer links & NIST CSF 2.0 summary       |    |  POA&M       |                                   |
+-------------------------------------------+    | REVIEW       |                                   |
                                                 |  Auditor Q.  |                                   |
MOBILE (< 1024px) WORKBENCH                      | TOOLS        |                                   |
+-------------------------------------------+    |  Quick Scan  |                                   |
| [=] [Logo] Assetra      [Org] [Role]      |    |  User Manual |                                   |
+-------------------------------------------+    | ORGANIZATION |                                   |
| Slide-over left drawer opens on [=]       |    |  Members     |                                   |
+-------------------------------------------+    |  Audit Log   |                                   |
                                                 |--------------|                                   |
                                                 | user@org.com |                                   |
                                                 | Password Out |                                   |
                                                 +--------------+-----------------------------------+
```

**Sidebar Details (`frontend/app/components/AppSidebar.tsx`):**
- Desktop (`lg+`, `>= 1024px`): fixed `w-60` (`240px`) left rail (`bg-[#07090e]`, `border-r border-white/[0.08]`), main content gets `lg:pl-60`.
- Mobile/Tablet (`< 1024px`): sticky `h-14` top bar with hamburger button (`aria-expanded`, `aria-label="Open navigation menu"`), `<AssetraLogo size="sm" />`, and active org name; tapping opens a left slide-over drawer with backdrop and `Escape` close.
- Active route highlighting: `usePathname()` highlights the active nav item with a left `2px` `#B19EEF` bar and `bg-[#B19EEF]/10 text-white`.
- Role gating matches existing server/UI rules:
  - `Auditor Queue` shown when `role === "auditor" || orgs.some(o => o.role === "auditor")`.
  - `Members` shown when `role === "org_admin"`.
  - `Audit Log` shown when `role === "org_admin" || role === "security_lead" || role === "auditor"`.
- Bottom footer pins user email, `Change password` (opens `ChangePasswordModal`), and `Sign out` (`/logout`).
- **Inner page padding normalization:** Workbench pages currently use `pt-24` or `pt-28` to clear the old floating pill navbar. Under `AppShell`, replace those oversized top paddings with consistent `pt-6 lg:pt-8` (and remove the redundant bottom-of-page decorative purple gradient divs from inner pages so the workspace stays calm and focused).

### B. Public Landing Page (`frontend/app/page.tsx`)

Left-aligned hero with asymmetric two-column desktop grid (copy left, live-styled proof card right) over `<HeroBackdrop />`:

```text
+-------------------------------------------------------------------------+
| [Logo] Assetra        Workflow   Capabilities   Roles   Manual          |
|                                              [Sign in] [Start an audit] |
+-------------------------------------------------------------------------+
|  HERO (min-h-[84vh], CSS Atmospheric Horizon rising from bottom)        |
|                                                                         |
|  Prove your security posture.       +---------------------------------+ |
|  Do not just claim it.              | CTRL-ENC-TRANSIT · Protect      | |
|                                     | Claimed: 4.0 -> Effective: 2.00 | |
|  Assetra runs deterministic NIST    | [!] EVIDENCE_CONFLICT (Rule R4) | |
|  CSF 2.0 audits backed by passive   | Scan found NO_HTTPS_REDIRECT on | |
|  scans, SHA-256 evidence, and       | portal.acme.com (High, High-CIA)| |
|  independent auditor sign-off.      | Auditor decision required       | |
|                                     +---------------------------------+ |
|  [Start an audit]  [Read the manual]                                    |
|  Deterministic scoring · 6 NIST CSF 2.0 functions · Multi-tenant RBAC   |
+-------------------------------------------------------------------------+
|  01 -> 04 HOW AN AUDIT RUNS (4-column horizontal sequence)              |
|  01 Register & verify | 02 Scan & collect | 03 Assess | 04 Sign off     |
+-------------------------------------------------------------------------+
|  DETERMINISTIC PROOF (2 alternating clean UI artifact panels, no photos)|
|  Panel A: Verification Rules + Separation of Duties preview             |
|  Panel B: Frozen Gap Report + Live POA&M Remediation Tracker preview    |
+-------------------------------------------------------------------------+
|  FOUR ROLES, CLEAR BOUNDARIES (4-column role permissions table/cards)   |
|  Org Admin | Security Lead | Contributor | Auditor                      |
+-------------------------------------------------------------------------+
|  CLOSING CTA BAND ("Start your first NIST CSF 2.0 assessment")          |
+-------------------------------------------------------------------------+
|  STRUCTURED FOOTER (Logo + tagline | Product | Docs | Security model)   |
+-------------------------------------------------------------------------+
```

### C. Structured Footer (`frontend/app/components/Footer.tsx`)
- Rendered on public routes by `AppShell`.
- Clean 4-column responsive grid (`border-t border-white/[0.08] bg-[#05070b]`):
  1. `<AssetraLogo size="sm" />` + 1-sentence factual description ("Deterministic cybersecurity risk and NIST CSF 2.0 audit platform.").
  2. **Product:** Workflow (`/#workflow`), Capabilities (`/#capabilities`), Roles (`/#roles`), Sign In (`/auth#login`).
  3. **Resources:** User Manual (`/user-manual`), Create Account (`/auth#register`).
  4. **Architecture:** Plain-text factual notes (NIST CSF 2.0 · NIST SP 800-30 residual risk · SHA-256 evidence integrity · Role-based separation of duties).
- Bottom bar: copyright line + plain status/version note.

## 7. Files to Create, Modify & Delete

- **Create:**
  - `frontend/app/components/AssetraLogo.tsx`
  - `frontend/app/components/HeroBackdrop.tsx`
  - `frontend/app/components/MarketingHeader.tsx`
  - `frontend/app/components/AppSidebar.tsx`
  - `frontend/app/components/AppShell.tsx`
  - `frontend/app/components/Footer.tsx`
  - `frontend/app/components/landing/ProofPreviewCard.tsx` (hero deterministic rule-conflict artifact)
  - `frontend/app/components/landing/WorkflowSteps.tsx` (01–04 audit lifecycle)
  - `frontend/app/components/landing/ProductShowcase.tsx` (verification rules & frozen report/POA&M UI previews)
  - `frontend/app/components/landing/RolesGrid.tsx` (4-role RBAC summary)
- **Modify:**
  - `frontend/app/layout.tsx` (load `Plus_Jakarta_Sans`, `Inter`, `JetBrains_Mono`; swap `NavbarProvider`/`NavbarWrapper` for `AppShell`)
  - `frontend/app/globals.css` (define CSS variables, font utility mappings, silk-drift keyframes with `prefers-reduced-motion` guard, remove legacy unused `.glass-card` blue tint)
  - `frontend/app/page.tsx` (complete rewrite using new landing components)
  - `frontend/app/auth/page.tsx`, `frontend/app/auth/reset-password/page.tsx`, `frontend/app/components/BackendStartupGate.tsx` (adopt `<AssetraLogo />` and display font token; keep `/auth`'s horizon glow intact)
  - Inner workbench pages (`dashboard`, `assets`, `assessments`, `assessments/[id]`, `assessments/[id]/report`, `evidence`, `poam`, `auditor`, `auditor/[assessmentId]`, `org/members`, `org/audit-log`, `check-url`, `check-url/result`): normalize top padding (`pt-6 lg:pt-8`) for `AppSidebar` layout and align heading font (`font-display`)
  - `frontend/next.config.ts`: remove `https://images.unsplash.com` from `img-src` CSP
  - `frontend/package.json`: uninstall `ogl` (and check whether `framer-motion` / `motion` are still imported anywhere; remove only if unused)
- **Delete (dead legacy landing components once replaced):**
  - `frontend/app/components/landingBackground.tsx`
  - `frontend/app/components/Typewriter.tsx`
  - `frontend/app/components/gradientText.tsx`
  - `frontend/app/components/FlipFeatureCard.tsx`
  - `frontend/app/components/Navbar.tsx`, `NavbarWrapper.tsx`, `frontend/app/context/NavbarContext.tsx`
  - `frontend/app/layouts/BentoGrid.tsx`, `ContentSection.tsx`, `FeatureSection.tsx`, `ListLayout.tsx`, `RowLayout.tsx`, `StatsSection.tsx` (verify zero remaining callers before deletion)

## 8. Left to the Builder
- Exact SVG path coordinates of the geometric shield emblem in `AssetraLogo.tsx` (within the `#B19EEF`/`#3d0be0` 24×24 constraint).
- Micro-spacing, hover transition durations, and responsive breakpoints inside the landing preview mockups.
- Auditing whether `framer-motion` or `motion` have any remaining imports outside deleted landing components before deciding whether to uninstall them.
