import { expect, test } from "@playwright/test";
import {
  attachErrorGuards,
  registerUserViaUi,
  resetE2EState,
} from "./helpers";

const USER = {
  fullName: "Admin Shell",
  email: "shell-admin@acme.test",
  password: "StrongPassword123!",
};

test.describe("App Shell & Navigation", () => {
  test.beforeEach(async ({ request }) => {
    await resetE2EState(request);
  });

  test("desktop sidebar, org switcher, role-gated links, and mobile drawer work cleanly", async ({
    page,
  }) => {
    const guards = attachErrorGuards(page, {
      allowedResourceErrors: [
        { status: 401, urlPattern: /\/api\/v1\/auth\/(me|refresh)$/ },
      ],
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await registerUserViaUi(page, USER);

    // Create two organizations via authenticated request context
    const alphaRes = await page.request.post("/api/v1/orgs", {
      data: { name: "Org Alpha", business_sector: "SaaS" },
    });
    expect(alphaRes.ok()).toBeTruthy();

    const betaRes = await page.request.post("/api/v1/orgs", {
      data: { name: "Org Beta", business_sector: "Finance" },
    });
    expect(betaRes.ok()).toBeTruthy();

    await page.goto("/dashboard");

    // Authenticated workspace uses AppSidebar, NOT MarketingHeader
    const sidebar = page.locator('[data-testid="app-sidebar"]');
    await expect(sidebar).toBeVisible();
    await expect(
      page.getByRole("navigation", { name: "Primary" })
    ).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: "Start an audit" })
    ).toHaveCount(0);

    // Org Switcher inside sidebar switches between Org Alpha and Org Beta
    const switcher = sidebar.getByLabel("Active organization");
    await expect(switcher).toBeVisible();
    const alphaOptionValue = await switcher
      .locator("option", { hasText: "Org Alpha" })
      .getAttribute("value");
    const betaOptionValue = await switcher
      .locator("option", { hasText: "Org Beta" })
      .getAttribute("value");
    expect(alphaOptionValue).toBeTruthy();
    expect(betaOptionValue).toBeTruthy();

    await switcher.selectOption(betaOptionValue!);
    await expect(
      page.getByRole("heading", { name: "Org Beta" })
    ).toBeVisible();

    await switcher.selectOption(alphaOptionValue!);
    await expect(
      page.getByRole("heading", { name: "Org Alpha" })
    ).toBeVisible();

    // Role-gated links for org_admin (not an auditor in any org)
    await expect(sidebar.getByRole("link", { name: "Members" })).toBeVisible();
    await expect(sidebar.getByRole("link", { name: "Audit Log" })).toBeVisible();
    await expect(
      sidebar.getByRole("link", { name: "Auditor Queue" })
    ).toHaveCount(0);

    // Navigate to Assessments -> verify active link state
    const assessmentsLink = sidebar.getByRole("link", { name: "Assessments" });
    await assessmentsLink.click();
    await page.waitForURL((url) => url.pathname === "/assessments");
    await expect(assessmentsLink).toHaveAttribute("aria-current", "page");

    // Navigate to /user-manual -> public shell renders without AppSidebar
    await page.goto("/user-manual");
    await expect(
      page.getByRole("navigation", { name: "Primary" })
    ).toBeVisible();
    await expect(page.getByRole("contentinfo")).toBeVisible();
    await expect(sidebar).toHaveCount(0);

    // Mobile viewport check
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/dashboard");

    await expect(sidebar).toBeHidden();
    const noDashboardOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    );
    expect(noDashboardOverflow).toBe(true);

    const menuBtn = page.locator('[data-testid="mobile-menu-button"]');
    await expect(menuBtn).toBeVisible();
    await menuBtn.click();

    const drawer = page.locator('[data-testid="mobile-sidebar-drawer"]');
    await expect(drawer).toBeVisible();

    await drawer.getByRole("link", { name: "Assets" }).click();
    await page.waitForURL((url) => url.pathname === "/assets");
    await expect(drawer).toBeHidden();

    const noOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    );
    expect(noOverflow).toBe(true);

    guards.assertNoErrors();
  });
});
