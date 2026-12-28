import { expect, test } from "@playwright/test";
import { attachErrorGuards } from "./helpers";

const HERO_HEADING = "Prove your security posture. Do not just claim it.";

test.describe("Landing Page & Security Headers", () => {
  test("desktop renders full landing content and exact security headers", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });

    const guards = attachErrorGuards(page, {
      allowedResourceErrors: [
        { status: 401, urlPattern: /\/api\/v1\/auth\/(me|refresh)$/ },
      ],
    });

    const response = await page.goto("/");
    expect(response, "Main GET / response must exist").not.toBeNull();
    expect(response!.status()).toBe(200);

    const headers = response!.headers();
    expect(headers["content-security-policy"]).toContain(
      "img-src 'self' data: blob:"
    );
    expect(headers["content-security-policy"]).not.toContain(
      "images.unsplash.com"
    );
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["referrer-policy"]).toBe(
      "strict-origin-when-cross-origin"
    );
    expect(headers["permissions-policy"]).toBeTruthy();
    expect(headers["x-powered-by"]).toBeUndefined();

    // Wait for startup gate to clear and hero to render
    await expect(
      page.getByRole("heading", { name: HERO_HEADING })
    ).toBeVisible();

    // MarketingHeader & Footer
    await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible();
    await expect(page.getByRole("contentinfo")).toBeVisible();

    // ProofPreviewCard
    await expect(page.getByText("CTRL-ENC-TRANSIT")).toBeVisible();
    await expect(page.getByText("2.00").first()).toBeVisible();
    await expect(page.getByText("NO_HTTPS_REDIRECT").first()).toBeVisible();

    // #workflow (01..04)
    const workflow = page.locator("#workflow");
    await expect(workflow).toBeVisible();
    for (const stepNum of ["01", "02", "03", "04"]) {
      await expect(workflow.getByText(stepNum, { exact: true })).toBeVisible();
    }

    // #capabilities
    await expect(page.locator("#capabilities")).toBeVisible();

    // #roles (4 roles)
    const roles = page.locator("#roles");
    await expect(roles).toBeVisible();
    await expect(roles.locator("article")).toHaveCount(4);
    for (const roleName of [
      "Org Admin",
      "Security Lead",
      "Contributor",
      "Auditor",
    ]) {
      await expect(
        roles.getByRole("heading", { name: roleName })
      ).toBeVisible();
    }

    guards.assertNoErrors();
  });

  test("mobile has no horizontal overflow and toggles navigation menu cleanly", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });

    const guards = attachErrorGuards(page, {
      allowedResourceErrors: [
        { status: 401, urlPattern: /\/api\/v1\/auth\/(me|refresh)$/ },
      ],
    });

    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: HERO_HEADING })
    ).toBeVisible();

    const noOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    );
    expect(noOverflow).toBe(true);

    const toggle = page.getByRole("button", { name: "Toggle navigation menu" });
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");

    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    const mobileNav = page.getByRole("navigation", { name: "Mobile navigation" });
    await expect(mobileNav).toBeVisible();
    await expect(mobileNav.getByRole("link", { name: "Workflow" })).toBeVisible();

    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(mobileNav).toBeHidden();

    guards.assertNoErrors();
  });
});
