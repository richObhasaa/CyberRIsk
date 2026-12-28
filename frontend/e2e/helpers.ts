import { expect, type APIRequestContext, type Page } from "@playwright/test";

export const E2E_BACKEND_URL = "http://127.0.0.1:4100";

export async function setHealthMode(
  request: APIRequestContext,
  status: 200 | 503
): Promise<void> {
  const response = await request.post(`${E2E_BACKEND_URL}/__e2e/health-mode`, {
    data: { status },
  });
  expect(
    response.ok(),
    `Failed to set E2E health mode to ${status}: ${response.status()} ${await response.text()}`
  ).toBeTruthy();
}

export async function resetE2EState(
  request: APIRequestContext
): Promise<void> {
  await setHealthMode(request, 200);
  const response = await request.post(`${E2E_BACKEND_URL}/__e2e/reset`);
  expect(
    response.ok(),
    `Failed to reset E2E state: ${response.status()} ${await response.text()}`
  ).toBeTruthy();
}

export function attachErrorGuards(
  page: Page,
  options?: {
    ignoreConsolePatterns?: RegExp[];
    allowedResourceErrors?: Array<{ status: number; urlPattern: RegExp }>;
  }
): { assertNoErrors: () => void } {
  const ignorePatterns = options?.ignoreConsolePatterns ?? [];
  const allowedResourceErrors = options?.allowedResourceErrors ?? [];
  const errors: string[] = [];

  page.on("pageerror", (error) => {
    errors.push(`[pageerror] ${error.stack ?? error.message}`);
  });

  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    const text = msg.text();
    const url = msg.location().url;
    if (ignorePatterns.some((pattern) => pattern.test(text))) return;
    if (
      allowedResourceErrors.some(
        (rule) =>
          text.includes(`status of ${rule.status}`) && rule.urlPattern.test(url)
      )
    ) {
      return;
    }
    errors.push(`[console.error] ${text}${url ? ` (${url})` : ""}`);
  });

  return {
    assertNoErrors() {
      expect(
        errors,
        `Unexpected browser errors detected:\n${errors.join("\n")}`
      ).toEqual([]);
    },
  };
}

export async function registerUserViaUi(
  page: Page,
  user: { email: string; password: string; fullName: string }
): Promise<void> {
  await page.goto("/auth#register");
  await expect(
    page.getByRole("heading", { name: "Create Account" })
  ).toBeVisible();

  await page.getByPlaceholder("Enter your name (optional)").fill(user.fullName);
  await page.getByPlaceholder("Enter your email").fill(user.email);
  await page.getByPlaceholder("Enter your password").fill(user.password);

  await page.getByRole("button", { name: "Register", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/dashboard");
}

export async function signInViaUi(
  page: Page,
  user: { email: string; password: string },
  nextUrl?: string
): Promise<void> {
  const authPath = nextUrl
    ? `/auth?next=${encodeURIComponent(nextUrl)}#login`
    : "/auth#login";
  await page.goto(authPath);
  await expect(
    page.getByRole("heading", { name: "Welcome Back" })
  ).toBeVisible();

  await page.getByPlaceholder("Enter your email").fill(user.email);
  await page.getByPlaceholder("Enter your password").fill(user.password);

  await page.getByRole("button", { name: "Sign In", exact: true }).click();

  const target = new URL(nextUrl ?? "/dashboard", "http://127.0.0.1:3000");
  await page.waitForURL(
    (url) =>
      url.pathname === target.pathname &&
      (!target.search || url.search === target.search)
  );
}
