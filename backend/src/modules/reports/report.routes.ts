import { Router } from "express";
import { requireAuth } from "../../middleware/requireAuth";
import { requireOrgRole } from "../../middleware/requireOrgRole";
import { validate } from "../../middleware/validate";
import { assessmentIdParamsSchema } from "../assessments/assessment.schemas";
import { getOrgDashboard } from "./dashboard.service";
import { getAssessmentReport } from "./report.service";

function getParam(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] : value ?? "";
}

export const reportRouter = Router({ mergeParams: true });

reportRouter.get(
  "/:id/report",
  requireAuth,
  requireOrgRole(),
  validate({ params: assessmentIdParamsSchema }),
  async (req, res, next) => {
    try {
      const report = await getAssessmentReport(
        req.orgMembership!.organizationId,
        getParam(req.params.id)
      );
      res.status(200).json({ success: true, ...report });
    } catch (err) {
      next(err);
    }
  }
);

export const dashboardRouter = Router({ mergeParams: true });

dashboardRouter.get("/", requireAuth, requireOrgRole(), async (req, res, next) => {
  try {
    const dashboard = await getOrgDashboard(req.orgMembership!.organizationId);
    res.status(200).json({ success: true, ...dashboard });
  } catch (err) {
    next(err);
  }
});
