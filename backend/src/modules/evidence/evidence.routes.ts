import { Router, type RequestHandler } from "express";
import multer from "multer";
import { getClientIp } from "../../middleware/clientIp";
import { AppError } from "../../middleware/errorHandler";
import { requireAuth } from "../../middleware/requireAuth";
import { requireOrgRole } from "../../middleware/requireOrgRole";
import { validate } from "../../middleware/validate";
import {
  evidenceIdParamsSchema,
  uploadEvidenceSchema,
  verifyEvidenceSchema,
  type UploadEvidenceInput,
  type VerifyEvidenceInput,
} from "./evidence.schemas";
import {
  createEvidenceDownloadUrl,
  deleteEvidence,
  listEvidence,
  MAX_EVIDENCE_FILE_BYTES,
  uploadEvidence,
  verifyEvidence,
} from "./evidence.service";

function getParam(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] : value ?? "";
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_EVIDENCE_FILE_BYTES },
});

const handleSingleFileUpload: RequestHandler = (req, res, next) => {
  upload.single("file")(req, res, (err: unknown) => {
    if (!err) {
      next();
      return;
    }
    if (err instanceof multer.MulterError) {
      if (err.code === "LIMIT_FILE_SIZE") {
        next(
          new AppError(413, "FILE_TOO_LARGE", "File exceeds 10 MB limit")
        );
        return;
      }
      next(new AppError(422, "UPLOAD_ERROR", err.message));
      return;
    }
    next(err);
  });
};

const requireUploadedFile: RequestHandler = (req, _res, next) => {
  if (!req.file) {
    next(new AppError(422, "FILE_REQUIRED", "Evidence file is required"));
    return;
  }
  next();
};

export const evidenceRouter = Router({ mergeParams: true });

evidenceRouter.get(
  "/",
  requireAuth,
  requireOrgRole(),
  async (req, res, next) => {
    try {
      const evidence = await listEvidence(req.orgMembership!.organizationId);
      res.status(200).json({
        success: true,
        evidence,
      });
    } catch (err) {
      next(err);
    }
  }
);

evidenceRouter.post(
  "/",
  requireAuth,
  requireOrgRole(["org_admin", "security_lead", "contributor"]),
  handleSingleFileUpload,
  requireUploadedFile,
  validate({ body: uploadEvidenceSchema }),
  async (req, res, next) => {
    try {
      const evidence = await uploadEvidence(
        req.orgMembership!.organizationId,
        req.user!.id,
        req.body as UploadEvidenceInput,
        req.file!,
        getClientIp(req)
      );
      res.status(201).json({
        success: true,
        evidence,
      });
    } catch (err) {
      next(err);
    }
  }
);

evidenceRouter.get(
  "/:evidenceId/download",
  requireAuth,
  requireOrgRole(),
  validate({ params: evidenceIdParamsSchema }),
  async (req, res, next) => {
    try {
      const result = await createEvidenceDownloadUrl(
        req.orgMembership!.organizationId,
        getParam(req.params.evidenceId)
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

evidenceRouter.patch(
  "/:evidenceId/verify",
  requireAuth,
  requireOrgRole(["auditor"]),
  validate({ params: evidenceIdParamsSchema, body: verifyEvidenceSchema }),
  async (req, res, next) => {
    try {
      const evidence = await verifyEvidence(
        req.orgMembership!.organizationId,
        getParam(req.params.evidenceId),
        req.user!.id,
        req.body as VerifyEvidenceInput,
        getClientIp(req)
      );
      res.status(200).json({
        success: true,
        evidence,
      });
    } catch (err) {
      next(err);
    }
  }
);

evidenceRouter.delete(
  "/:evidenceId",
  requireAuth,
  requireOrgRole(["org_admin", "security_lead"]),
  validate({ params: evidenceIdParamsSchema }),
  async (req, res, next) => {
    try {
      await deleteEvidence(
        req.orgMembership!.organizationId,
        getParam(req.params.evidenceId),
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

export default evidenceRouter;
