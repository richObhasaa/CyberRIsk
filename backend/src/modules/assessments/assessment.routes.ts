import { Router } from "express";
import { getClientIp } from "../../middleware/clientIp";
import { requireAuth } from "../../middleware/requireAuth";
import { requireOrgRole } from "../../middleware/requireOrgRole";
import { validate } from "../../middleware/validate";
import {
  assessmentIdParamsSchema,
  controlEvidenceParamsSchema,
  controlParamsSchema,
  createAssessmentSchema,
  finalizeAssessmentSchema,
  linkEvidenceSchema,
  reviewAssessmentSchema,
  scopingSchema,
  updateControlAssessmentSchema,
  type CreateAssessmentInput,
  type FinalizeAssessmentInput,
  type LinkEvidenceInput,
  type ReviewAssessmentInput,
  type ScopingInput,
  type UpdateControlAssessmentInput,
} from "./assessment.schemas";
import {
  createAssessment,
  deleteAssessment,
  finalizeAssessment,
  getAssessmentDetail,
  getAuditorQueue,
  linkEvidenceToControl,
  listAssessments,
  reviewAssessment,
  submitAssessment,
  unlinkEvidenceFromControl,
  updateControlAssessment,
  updateScoping,
  withdrawAssessment,
} from "./assessment.service";

function getParam(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] : value ?? "";
}

export const assessmentRouter = Router({ mergeParams: true });

assessmentRouter.get(
  "/",
  requireAuth,
  requireOrgRole(),
  async (req, res, next) => {
    try {
      const assessments = await listAssessments(req.orgMembership!.organizationId);
      res.status(200).json({
        success: true,
        assessments,
      });
    } catch (err) {
      next(err);
    }
  }
);

assessmentRouter.post(
  "/",
  requireAuth,
  requireOrgRole(["org_admin", "security_lead"]),
  validate({ body: createAssessmentSchema }),
  async (req, res, next) => {
    try {
      const { assessment, carryForwardSummary } = await createAssessment(
        req.orgMembership!.organizationId,
        req.user!.id,
        req.body as CreateAssessmentInput,
        getClientIp(req)
      );
      res.status(201).json({
        success: true,
        assessment,
        ...(carryForwardSummary ? { carryForwardSummary } : {}),
      });
    } catch (err) {
      next(err);
    }
  }
);

assessmentRouter.get(
  "/:id",
  requireAuth,
  requireOrgRole(),
  validate({ params: assessmentIdParamsSchema }),
  async (req, res, next) => {
    try {
      const detail = await getAssessmentDetail(
        req.orgMembership!.organizationId,
        getParam(req.params.id)
      );
      res.status(200).json({
        success: true,
        ...detail,
      });
    } catch (err) {
      next(err);
    }
  }
);

assessmentRouter.patch(
  "/:id/scoping",
  requireAuth,
  requireOrgRole(["org_admin", "security_lead"]),
  validate({ params: assessmentIdParamsSchema, body: scopingSchema }),
  async (req, res, next) => {
    try {
      const assessment = await updateScoping(
        req.orgMembership!.organizationId,
        getParam(req.params.id),
        req.user!.id,
        req.body as ScopingInput,
        getClientIp(req)
      );
      res.status(200).json({
        success: true,
        assessment,
      });
    } catch (err) {
      next(err);
    }
  }
);

assessmentRouter.put(
  "/:id/controls/:controlId",
  requireAuth,
  requireOrgRole(["org_admin", "security_lead", "contributor"]),
  validate({ params: controlParamsSchema, body: updateControlAssessmentSchema }),
  async (req, res, next) => {
    try {
      const controlAssessment = await updateControlAssessment({
        orgId: req.orgMembership!.organizationId,
        assessmentId: getParam(req.params.id),
        controlId: getParam(req.params.controlId),
        actorUserId: req.user!.id,
        role: req.orgMembership!.role,
        audienceTag: req.orgMembership!.audienceTag,
        input: req.body as UpdateControlAssessmentInput,
        ipAddress: getClientIp(req),
      });
      res.status(200).json({
        success: true,
        controlAssessment,
      });
    } catch (err) {
      next(err);
    }
  }
);

assessmentRouter.post(
  "/:id/controls/:controlId/evidence",
  requireAuth,
  requireOrgRole(["org_admin", "security_lead", "contributor"]),
  validate({ params: controlParamsSchema, body: linkEvidenceSchema }),
  async (req, res, next) => {
    try {
      const controlAssessment = await linkEvidenceToControl({
        orgId: req.orgMembership!.organizationId,
        assessmentId: getParam(req.params.id),
        controlId: getParam(req.params.controlId),
        evidenceId: (req.body as LinkEvidenceInput).evidence_id,
        actorUserId: req.user!.id,
        role: req.orgMembership!.role,
        audienceTag: req.orgMembership!.audienceTag,
        ipAddress: getClientIp(req),
      });
      res.status(200).json({
        success: true,
        controlAssessment,
      });
    } catch (err) {
      next(err);
    }
  }
);

assessmentRouter.delete(
  "/:id/controls/:controlId/evidence/:evidenceId",
  requireAuth,
  requireOrgRole(["org_admin", "security_lead", "contributor"]),
  validate({ params: controlEvidenceParamsSchema }),
  async (req, res, next) => {
    try {
      const controlAssessment = await unlinkEvidenceFromControl({
        orgId: req.orgMembership!.organizationId,
        assessmentId: getParam(req.params.id),
        controlId: getParam(req.params.controlId),
        evidenceId: getParam(req.params.evidenceId),
        actorUserId: req.user!.id,
        role: req.orgMembership!.role,
        audienceTag: req.orgMembership!.audienceTag,
        ipAddress: getClientIp(req),
      });
      res.status(200).json({
        success: true,
        controlAssessment,
      });
    } catch (err) {
      next(err);
    }
  }
);

assessmentRouter.post(
  "/:id/submit",
  requireAuth,
  requireOrgRole(["org_admin", "security_lead"]),
  validate({ params: assessmentIdParamsSchema }),
  async (req, res, next) => {
    try {
      const { assessment, droppedAssets } = await submitAssessment(
        req.orgMembership!.organizationId,
        getParam(req.params.id),
        req.user!.id,
        getClientIp(req)
      );
      res.status(200).json({
        success: true,
        assessment,
        dropped_assets: droppedAssets,
      });
    } catch (err) {
      next(err);
    }
  }
);

assessmentRouter.post(
  "/:id/review",
  requireAuth,
  requireOrgRole(["auditor"]),
  validate({ params: assessmentIdParamsSchema, body: reviewAssessmentSchema }),
  async (req, res, next) => {
    try {
      const assessment = await reviewAssessment(
        req.orgMembership!.organizationId,
        getParam(req.params.id),
        req.user!.id,
        req.body as ReviewAssessmentInput,
        getClientIp(req)
      );
      res.status(200).json({
        success: true,
        assessment,
      });
    } catch (err) {
      next(err);
    }
  }
);

assessmentRouter.post(
  "/:id/finalize",
  requireAuth,
  requireOrgRole(["auditor"]),
  validate({ params: assessmentIdParamsSchema, body: finalizeAssessmentSchema }),
  async (req, res, next) => {
    try {
      const result = await finalizeAssessment(
        req.orgMembership!.organizationId,
        getParam(req.params.id),
        req.user!.id,
        req.body as FinalizeAssessmentInput,
        getClientIp(req)
      );
      res.status(200).json({
        success: true,
        ...result,
      });
    } catch (err) {
      next(err);
    }
  }
);

assessmentRouter.delete(
  "/:id",
  requireAuth,
  requireOrgRole(["org_admin", "security_lead"]),
  validate({ params: assessmentIdParamsSchema }),
  async (req, res, next) => {
    try {
      await deleteAssessment(
        req.orgMembership!.organizationId,
        getParam(req.params.id),
        req.user!.id,
        getClientIp(req)
      );
      res.status(200).json({
        success: true,
      });
    } catch (err) {
      next(err);
    }
  }
);

assessmentRouter.post(
  "/:id/withdraw",
  requireAuth,
  requireOrgRole(["org_admin", "security_lead"]),
  validate({ params: assessmentIdParamsSchema }),
  async (req, res, next) => {
    try {
      const assessment = await withdrawAssessment(
        req.orgMembership!.organizationId,
        getParam(req.params.id),
        req.user!.id,
        getClientIp(req)
      );
      res.status(200).json({
        success: true,
        assessment,
      });
    } catch (err) {
      next(err);
    }
  }
);

export const auditorRouter = Router();

auditorRouter.get("/queue", requireAuth, async (req, res, next) => {
  try {
    const queue = await getAuditorQueue(req.user!.id);
    res.status(200).json({
      success: true,
      queue,
    });
  } catch (err) {
    next(err);
  }
});

export default assessmentRouter;
