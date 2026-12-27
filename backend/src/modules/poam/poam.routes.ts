import { Router } from "express";
import { getClientIp } from "../../middleware/clientIp";
import { scanRateLimiter } from "../../middleware/rateLimit";
import { requireAuth } from "../../middleware/requireAuth";
import { requireOrgRole } from "../../middleware/requireOrgRole";
import { validate } from "../../middleware/validate";
import {
  generatePoamSchema,
  listPoamQuerySchema,
  poamIdParamsSchema,
  updatePoamSchema,
  type GeneratePoamInput,
  type ListPoamQuery,
  type UpdatePoamInput,
} from "./poam.schemas";
import {
  generatePoamOnFinalize,
  listPoamItems,
  reverifyPoamItem,
  updatePoamItem,
} from "./poam.service";

function getParam(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] : value ?? "";
}

export const poamRouter = Router({ mergeParams: true });

poamRouter.get(
  "/",
  requireAuth,
  requireOrgRole(),
  validate({ query: listPoamQuerySchema }),
  async (req, res, next) => {
    try {
      const items = await listPoamItems(
        req.orgMembership!.organizationId,
        req.query as ListPoamQuery
      );
      res.status(200).json({ success: true, items });
    } catch (err) {
      next(err);
    }
  }
);

poamRouter.post(
  "/generate",
  requireAuth,
  requireOrgRole(["org_admin", "security_lead"]),
  validate({ body: generatePoamSchema }),
  async (req, res, next) => {
    try {
      const result = await generatePoamOnFinalize(
        (req.body as GeneratePoamInput).assessment_id,
        req.orgMembership!.organizationId,
        { userId: req.user!.id, ipAddress: getClientIp(req) }
      );
      res.status(200).json({ success: true, ...result });
    } catch (err) {
      next(err);
    }
  }
);

poamRouter.patch(
  "/:poamId",
  requireAuth,
  requireOrgRole(),
  validate({ params: poamIdParamsSchema, body: updatePoamSchema }),
  async (req, res, next) => {
    try {
      const item = await updatePoamItem({
        orgId: req.orgMembership!.organizationId,
        poamId: getParam(req.params.poamId),
        actorUserId: req.user!.id,
        role: req.orgMembership!.role,
        input: req.body as UpdatePoamInput,
        ipAddress: getClientIp(req),
      });
      res.status(200).json({ success: true, item });
    } catch (err) {
      next(err);
    }
  }
);

poamRouter.post(
  "/:poamId/reverify",
  requireAuth,
  requireOrgRole(),
  scanRateLimiter,
  validate({ params: poamIdParamsSchema }),
  async (req, res, next) => {
    try {
      const result = await reverifyPoamItem({
        orgId: req.orgMembership!.organizationId,
        poamId: getParam(req.params.poamId),
        actorUserId: req.user!.id,
        role: req.orgMembership!.role,
        ipAddress: getClientIp(req),
      });
      res.status(200).json({ success: true, ...result });
    } catch (err) {
      next(err);
    }
  }
);

export default poamRouter;
