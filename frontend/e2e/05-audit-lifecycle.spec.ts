import { expect, test } from "@playwright/test";
import {
  attachErrorGuards,
  registerUserViaUi,
  resetE2EState,
} from "./helpers";

const ADMIN = {
  fullName: "Acme Admin",
  email: "admin@acme.test",
  password: "AdminPassword123!",
};

const AUDITOR = {
  fullName: "Independent Auditor",
  email: "auditor@acme.test",
  password: "AuditorPassword123!",
};

interface AssessmentControlRow {
  id: string;
  code: string;
  domain_code: string;
  controlAssessment: {
    claimed_maturity: number | null;
    auditor_review_status: string;
  };
}

test.describe("Full Audit Lifecycle", () => {
  test.beforeEach(async ({ request }) => {
    await resetE2EState(request);
  });

  test("admin creates org, scans asset, submits assessment; auditor reviews & finalizes; gap report, POA&M, and audit log populate", async ({
    browser,
  }) => {
    const adminContext = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    const auditorContext = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });

    const adminPage = await adminContext.newPage();
    const auditorPage = await auditorContext.newPage();

    const adminGuards = attachErrorGuards(adminPage, {
      allowedResourceErrors: [
        { status: 401, urlPattern: /\/api\/v1\/auth\/(me|refresh)$/ },
      ],
    });
    const auditorGuards = attachErrorGuards(auditorPage, {
      allowedResourceErrors: [
        { status: 401, urlPattern: /\/api\/v1\/auth\/(me|refresh)$/ },
      ],
    });

    try {
      // 1. Admin registers, creates org "Acme Security" via UI, and invites auditor
      await registerUserViaUi(adminPage, ADMIN);
      await expect(
        adminPage.getByRole("heading", {
          name: "Create Your First Organization",
        })
      ).toBeVisible();

      await adminPage
        .getByPlaceholder("e.g. Acme Financial Corp")
        .fill("Acme Security");
      await adminPage
        .getByRole("button", { name: "Create Organization & Continue" })
        .click();

      await expect(
        adminPage.getByRole("heading", { name: "Acme Security" })
      ).toBeVisible();

      const orgsRes = await adminContext.request.get("/api/v1/orgs");
      expect(orgsRes.ok()).toBeTruthy();
      const orgsJson = (await orgsRes.json()) as {
        organizations: Array<{ id: string; name: string }>;
      };
      const orgId = orgsJson.organizations.find(
        (o) => o.name === "Acme Security"
      )?.id;
      expect(orgId).toBeTruthy();

      const inviteRes = await adminContext.request.post(
        `/api/v1/orgs/${orgId}/invites`,
        {
          data: {
            email: AUDITOR.email,
            role: "auditor",
          },
        }
      );
      expect(inviteRes.ok()).toBeTruthy();
      const inviteJson = (await inviteRes.json()) as {
        invite: { inviteUrl: string };
      };
      const invitePath = new URL(inviteJson.invite.inviteUrl).pathname;

      // 2. Auditor registers, accepts invite via UI, verifies sidebar role gating
      await registerUserViaUi(auditorPage, AUDITOR);
      await auditorPage.goto(invitePath);
      await expect(
        auditorPage.getByRole("heading", { name: "Organization Invitation" })
      ).toBeVisible();
      await auditorPage
        .getByRole("button", { name: "Accept Organization Invite" })
        .click();
      await auditorPage.waitForURL((url) => url.pathname === "/dashboard");

      const auditorSidebar = auditorPage.locator('[data-testid="app-sidebar"]');
      await expect(
        auditorSidebar.getByRole("link", { name: "Auditor Queue" })
      ).toBeVisible();
      await expect(
        auditorSidebar.getByRole("link", { name: "Members" })
      ).toHaveCount(0);

      // 3. Admin registers web asset portal.acme.com (High CIA) & runs passive scan via UI
      const assetRes = await adminContext.request.post(
        `/api/v1/orgs/${orgId}/assets`,
        {
          data: {
            name: "portal.acme.com",
            asset_type: "web_app",
            url: "https://portal.acme.com",
            environment: "prod",
            confidentiality: "high",
            integrity: "high",
            availability: "high",
          },
        }
      );
      expect(assetRes.ok()).toBeTruthy();
      const assetJson = (await assetRes.json()) as {
        asset: { id: string; name: string };
      };
      const assetId = assetJson.asset.id;

      await adminPage.goto("/assets");
      await expect(adminPage.getByText("portal.acme.com").first()).toBeVisible();
      await adminPage.getByRole("button", { name: "Run Scan" }).click();
      const scanDrawer = adminPage.getByRole("dialog");
      await expect(scanDrawer).toBeVisible({ timeout: 15_000 });
      await expect(
        scanDrawer.getByText("Missing HTTP to HTTPS Redirect").first()
      ).toBeVisible();
      await expect(
        scanDrawer.getByText("CTRL-ENC-TRANSIT").first()
      ).toBeVisible();
      await expect(
        scanDrawer.getByText("Missing Content-Security-Policy Header").first()
      ).toBeVisible();
      await expect(
        scanDrawer.getByText("CTRL-WEB-HARDENING").first()
      ).toBeVisible();

      // Create NIST CSF 2.0 assessment scoped to portal.acme.com
      const createAssessRes = await adminContext.request.post(
        `/api/v1/orgs/${orgId}/assessments`,
        {
          data: {
            title: "FY26 Baseline Audit",
            framework_code: "nist_csf_2",
            period_start: "2026-01-01",
            period_end: "2026-12-31",
            target_maturity_default: 3.5,
            asset_ids: [assetId],
          },
        }
      );
      expect(createAssessRes.ok()).toBeTruthy();
      const createAssessJson = (await createAssessRes.json()) as {
        assessment: { id: string };
      };
      const assessmentId = createAssessJson.assessment.id;

      // Open workspace UI and answer 2 controls through real ControlCard save queue
      await adminPage.goto(`/assessments/${assessmentId}`);
      await expect(
        adminPage.getByRole("heading", { name: "FY26 Baseline Audit" })
      ).toBeVisible();

      const cards = adminPage.locator("article");
      await expect(cards.first()).toBeVisible();

      await cards.nth(0).getByRole("button", { name: /3 · Defined/ }).click();
      await cards.nth(1).getByRole("button", { name: /4 · Managed/ }).click();

      await expect(cards.nth(0).getByText("Saved")).toBeVisible({
        timeout: 10_000,
      });
      await expect(cards.nth(1).getByText("Saved")).toBeVisible({
        timeout: 10_000,
      });

      // Fill remaining unanswered controls cleanly via authenticated API
      const detailRes = await adminContext.request.get(
        `/api/v1/orgs/${orgId}/assessments/${assessmentId}`
      );
      expect(detailRes.ok()).toBeTruthy();
      const detailJson = (await detailRes.json()) as {
        controls: AssessmentControlRow[];
      };
      const remaining = detailJson.controls.filter(
        (c) => c.controlAssessment.claimed_maturity === null
      );
      for (const ctrl of remaining) {
        const putRes = await adminContext.request.put(
          `/api/v1/orgs/${orgId}/assessments/${assessmentId}/controls/${ctrl.id}`,
          {
            data: {
              is_applicable: true,
              claimed_maturity: 3,
            },
          }
        );
        expect(putRes.ok()).toBeTruthy();
      }

      // Reload workspace so UI reflects all 36 answered controls, then submit via UI
      await adminPage.reload();
      await expect(adminPage.getByText(/Answered\s+36\/36/)).toBeVisible();

      const submitBtn = adminPage.getByRole("button", {
        name: "Submit for Auditor Review",
      });
      await expect(submitBtn).toBeEnabled();
      await submitBtn.click();

      await expect(
        adminPage.getByText(
          /Assessment submitted for independent auditor review/i
        )
      ).toBeVisible({ timeout: 10_000 });

      // 4. Auditor opens queue -> assessment -> verifies scope -> blocked finalization -> reviews -> finalizes
      await auditorPage.goto("/auditor");
      await expect(
        auditorPage.getByRole("heading", { name: "FY26 Baseline Audit" })
      ).toBeVisible();
      await auditorPage
        .getByRole("link", { name: "Review Assessment" })
        .click();

      await auditorPage.waitForURL((url) =>
        url.pathname.startsWith(`/auditor/${assessmentId}`)
      );
      await expect(
        auditorPage.getByText("portal.acme.com").first()
      ).toBeVisible();

      // Verify finalization is blocked while controls are Pending (UI drawer + server guard)
      await auditorPage
        .getByRole("button", { name: "Approve & Finalize" })
        .click();
      const finalizeDrawer = auditorPage.getByRole("dialog");
      await expect(
        finalizeDrawer.getByText(/still Pending review/i)
      ).toBeVisible();
      await expect(
        finalizeDrawer.getByRole("button", { name: "Finalize Assessment" })
      ).toBeDisabled();
      await finalizeDrawer
        .locator("button")
        .filter({ has: auditorPage.locator("svg") })
        .first()
        .click();

      const prematureFinalizeRes = await auditorContext.request.post(
        `/api/v1/orgs/${orgId}/assessments/${assessmentId}/finalize`,
        {
          data: {
            auditor_summary: "Attempting premature finalization before review.",
          },
        }
      );
      expect([400, 409, 422]).toContain(prematureFinalizeRes.status());

      // Review 1 sample control via UI and save
      const firstAuditorCard = auditorPage.locator("article").first();
      await firstAuditorCard
        .getByRole("button", { name: "Approve", exact: true })
        .click();
      await auditorPage.getByRole("button", { name: "Save Reviews" }).click();
      await expect(
        auditorPage.getByText("Control reviews saved.")
      ).toBeVisible({ timeout: 10_000 });

      // Complete remaining control reviews cleanly via authenticated API
      const auditorDetailRes = await auditorContext.request.get(
        `/api/v1/orgs/${orgId}/assessments/${assessmentId}`
      );
      expect(auditorDetailRes.ok()).toBeTruthy();
      const auditorDetailJson = (await auditorDetailRes.json()) as {
        controls: AssessmentControlRow[];
      };
      const pendingReviews = auditorDetailJson.controls
        .filter((c) => c.controlAssessment.auditor_review_status === "pending")
        .map((c) => ({
          control_id: c.id,
          auditor_review_status: "approved" as const,
        }));

      if (pendingReviews.length > 0) {
        const bulkReviewRes = await auditorContext.request.post(
          `/api/v1/orgs/${orgId}/assessments/${assessmentId}/review`,
          {
            data: {
              control_reviews: pendingReviews,
              request_revision: false,
            },
          }
        );
        expect(bulkReviewRes.ok()).toBeTruthy();
      }

      // Reload & finalize via UI
      await auditorPage.reload();
      await expect(auditorPage.getByText("Reviewed 36 / 36")).toBeVisible();

      await auditorPage
        .getByRole("button", { name: "Approve & Finalize" })
        .click();
      const openDrawer = auditorPage.getByRole("dialog");
      await openDrawer
        .getByPlaceholder(/Summarize the audit scope/i)
        .fill(
          "Independent audit completed across all 36 NIST CSF 2.0 controls with verified asset scope."
        );
      await openDrawer.locator('input[type="checkbox"]').check();
      await openDrawer
        .getByRole("button", { name: "Finalize Assessment" })
        .click();

      await expect(
        auditorPage.getByText("Assessment approved and permanently finalized.")
      ).toBeVisible({ timeout: 15_000 });

      // 5. Admin inspects Gap Report, POA&M tracker, and Audit Log
      await adminPage.goto(`/assessments/${assessmentId}/report`);
      await expect(
        adminPage.getByText(/Controls reviewed:\s*36\s*\/\s*36/)
      ).toBeVisible();

      await adminPage.goto("/poam");
      await expect(
        adminPage.getByRole("heading", { name: /POA&M|Remediation/i }).first()
      ).toBeVisible();
      await expect(
        adminPage.locator("main").getByRole("link", { name: "Audit report" }).first()
      ).toBeVisible({
        timeout: 10_000,
      });

      await adminPage.goto("/org/audit-log");
      await expect(
        adminPage.getByRole("heading", { name: "Audit Log" })
      ).toBeVisible();
      await expect(adminPage.getByText("ASSESSMENT_FINALIZED")).toBeVisible();
      await expect(adminPage.getByText("ASSESSMENT_SUBMITTED")).toBeVisible();

      adminGuards.assertNoErrors();
      auditorGuards.assertNoErrors();
    } finally {
      await adminContext.close();
      await auditorContext.close();
    }
  });
});
