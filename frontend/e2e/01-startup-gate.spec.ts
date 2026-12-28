import { expect, test } from "@playwright/test";
import { attachErrorGuards, setHealthMode } from "./helpers";

const HERO_HEADING = "Prove your security posture. Do not just claim it.";

test.describe("Startup Gate", () => {
  test.afterEach(async ({ request }) => {
    await setHealthMode(request, 200);
  });

  test("blocks app until backend health returns 200, then reveals landing page without reload", async ({
    page,
    request,
  }) => {
    await setHealthMode(request, 503);

    const guards = attachErrorGuards(page, {
      allowedResourceErrors: [
        { status: 503, urlPattern: /\/api\/v1\/health$/ },
        { status: 401, urlPattern: /\/api\/v1\/auth\/(me|refresh)$/ },
      ],
    });

    await page.goto("/");

    const gate = page.locator('[role="status"]');
    await expect(gate).toBeVisible();
    await expect(gate).toContainText(/Connecting to Assetra|Waking up/);
    await expect(
      page.getByRole("heading", { name: HERO_HEADING })
    ).toHaveCount(0);

    await setHealthMode(request, 200);

    await expect(gate).toBeHidden({ timeout: 15_000 });
    await expect(
      page.getByRole("heading", { name: HERO_HEADING })
    ).toBeVisible();

    guards.assertNoErrors();
  });
});
