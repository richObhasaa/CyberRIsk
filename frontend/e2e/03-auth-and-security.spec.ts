import { expect, test } from "@playwright/test";
import {
  attachErrorGuards,
  registerUserViaUi,
  resetE2EState,
  signInViaUi,
} from "./helpers";

const USER = {
  fullName: "Alice Security",
  email: "alice@acme.test",
  password: "InitialPassword123!",
};
const NEW_PASSWORD = "UpdatedPassword456!";

test.describe("Auth & Security", () => {
  test.beforeEach(async ({ request }) => {
    await resetE2EState(request);
  });

  test("register, change password from sidebar, sign out, and sign in with new password", async ({
    page,
  }) => {
    const guards = attachErrorGuards(page, {
      allowedResourceErrors: [
        { status: 401, urlPattern: /\/api\/v1\/auth\/(me|refresh)$/ },
      ],
    });

    await registerUserViaUi(page, USER);
    await expect(
      page.getByRole("heading", { name: "Create Your First Organization" })
    ).toBeVisible();

    const sidebar = page.locator('[data-testid="app-sidebar"]');
    await expect(sidebar).toBeVisible();
    await sidebar.getByRole("button", { name: "Change password" }).click();

    await expect(
      page.getByRole("heading", { name: "Change Password" })
    ).toBeVisible();
    await page.getByPlaceholder("Enter current password").fill(USER.password);
    await page.getByPlaceholder("At least 8 characters").fill(NEW_PASSWORD);
    await page.getByPlaceholder("Re-enter new password").fill(NEW_PASSWORD);
    await page.getByRole("button", { name: "Update Password" }).click();

    await expect(
      page.getByText(/Password changed successfully|password has been updated/i)
    ).toBeVisible();
    await page.getByRole("button", { name: "Done" }).click();
    await expect(
      page.getByRole("heading", { name: "Change Password" })
    ).toBeHidden();

    // Sign out via sidebar link
    await sidebar.getByRole("link", { name: "Sign out" }).click();
    await page.waitForURL((url) => url.pathname === "/auth");
    await expect(
      page.getByRole("heading", { name: "Welcome Back" })
    ).toBeVisible();

    // Sign back in with NEW password
    await signInViaUi(page, { email: USER.email, password: NEW_PASSWORD });
    await expect(
      page.getByRole("heading", { name: "Create Your First Organization" })
    ).toBeVisible();

    guards.assertNoErrors();
  });

  test("blocks open-redirect targets on login next parameter", async ({
    page,
  }) => {
    const guards = attachErrorGuards(page, {
      allowedResourceErrors: [
        { status: 401, urlPattern: /\/api\/v1\/auth\/(me|refresh)$/ },
      ],
    });

    // Seed user via API
    const regRes = await page.request.post("/api/v1/auth/register", {
      data: {
        email: USER.email,
        password: USER.password,
        full_name: USER.fullName,
      },
    });
    expect(regRes.ok()).toBeTruthy();
    await page.request.post("/api/v1/auth/logout");

    // Attempt backslash open redirect
    await page.goto("/auth?next=/%5Cevil.example#login");
    await expect(
      page.getByRole("heading", { name: "Welcome Back" })
    ).toBeVisible();
    await page.getByPlaceholder("Enter your email").fill(USER.email);
    await page.getByPlaceholder("Enter your password").fill(USER.password);
    await page.getByRole("button", { name: "Sign In", exact: true }).click();
    await page.waitForURL((url) => url.pathname === "/dashboard");

    const firstUrl = new URL(page.url());
    expect(firstUrl.pathname).toBe("/dashboard");
    expect(firstUrl.origin).toBe("http://127.0.0.1:3000");
    await expect(
      page.getByRole("heading", { name: "Create Your First Organization" })
    ).toBeVisible();

    // Sign out via sidebar link and attempt protocol-relative open redirect
    await page
      .locator('[data-testid="app-sidebar"]')
      .getByRole("link", { name: "Sign out" })
      .click();
    await page.waitForURL((url) => url.pathname === "/auth");

    await page.goto("/auth?next=//evil.example#login");
    await expect(
      page.getByRole("heading", { name: "Welcome Back" })
    ).toBeVisible();
    await page.getByPlaceholder("Enter your email").fill(USER.email);
    await page.getByPlaceholder("Enter your password").fill(USER.password);
    await page.getByRole("button", { name: "Sign In", exact: true }).click();
    await page.waitForURL((url) => url.pathname === "/dashboard");

    const secondUrl = new URL(page.url());
    expect(secondUrl.pathname).toBe("/dashboard");
    expect(secondUrl.origin).toBe("http://127.0.0.1:3000");
    await expect(
      page.getByRole("heading", { name: "Create Your First Organization" })
    ).toBeVisible();

    guards.assertNoErrors();
  });

  test("handles forgot-password non-enumerating flow and missing reset token safely", async ({
    page,
  }) => {
    const guards = attachErrorGuards(page, {
      allowedResourceErrors: [
        { status: 401, urlPattern: /\/api\/v1\/auth\/(me|refresh)$/ },
      ],
    });

    await page.goto("/auth#login");
    await expect(
      page.getByRole("heading", { name: "Welcome Back" })
    ).toBeVisible();

    await page.getByRole("button", { name: "Forgot password?" }).click();
    await expect(
      page.getByRole("heading", { name: "Reset Password" })
    ).toBeVisible();

    await page.getByPlaceholder("Enter your email").fill("nonexistent@acme.test");
    await page.getByRole("button", { name: "Send Reset Link" }).click();

    await expect(
      page.getByText(
        "If an account exists for that email, a password reset link has been sent."
      )
    ).toBeVisible();

    await page.goto("/auth/reset-password");
    await expect(
      page.getByRole("heading", { name: "Reset Password" })
    ).toBeVisible();
    await expect(
      page.getByText(
        "This password reset link is missing or invalid. Please request a new reset link to continue."
      )
    ).toBeVisible();

    guards.assertNoErrors();
  });
});
