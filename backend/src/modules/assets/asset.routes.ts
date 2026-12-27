import { Router } from "express";
import { getClientIp } from "../../middleware/clientIp";
import { scanRateLimiter } from "../../middleware/rateLimit";
import { requireAuth } from "../../middleware/requireAuth";
import { requireOrgRole } from "../../middleware/requireOrgRole";
import { validate } from "../../middleware/validate";
import {
  assetIdParamsSchema,
  createAssetSchema,
  listAssetsQuerySchema,
  updateAssetSchema,
  type CreateAssetInput,
  type UpdateAssetInput,
} from "./asset.schemas";
import {
  createAsset,
  listAssets,
  listAssetScans,
  retireAsset,
  scanAsset,
  updateAsset,
  type AssetStatus,
} from "./asset.service";

function getParam(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] : value ?? "";
}

export const assetRouter = Router({ mergeParams: true });

assetRouter.get(
  "/",
  requireAuth,
  requireOrgRole(),
  validate({ query: listAssetsQuerySchema }),
  async (req, res, next) => {
    try {
      const status = req.query.status as AssetStatus | undefined;
      const assets = await listAssets(req.orgMembership!.organizationId, status);
      res.status(200).json({
        success: true,
        assets,
      });
    } catch (err) {
      next(err);
    }
  }
);

assetRouter.post(
  "/",
  requireAuth,
  requireOrgRole(["org_admin", "security_lead"]),
  validate({ body: createAssetSchema }),
  async (req, res, next) => {
    try {
      const asset = await createAsset(
        req.orgMembership!.organizationId,
        req.user!.id,
        req.body as CreateAssetInput,
        getClientIp(req)
      );
      res.status(201).json({
        success: true,
        asset,
      });
    } catch (err) {
      next(err);
    }
  }
);

assetRouter.patch(
  "/:assetId",
  requireAuth,
  requireOrgRole(["org_admin", "security_lead"]),
  validate({ params: assetIdParamsSchema, body: updateAssetSchema }),
  async (req, res, next) => {
    try {
      const asset = await updateAsset(
        req.orgMembership!.organizationId,
        getParam(req.params.assetId),
        req.user!.id,
        req.body as UpdateAssetInput,
        getClientIp(req)
      );
      res.status(200).json({
        success: true,
        asset,
      });
    } catch (err) {
      next(err);
    }
  }
);

assetRouter.post(
  "/:assetId/retire",
  requireAuth,
  requireOrgRole(["org_admin", "security_lead"]),
  validate({ params: assetIdParamsSchema }),
  async (req, res, next) => {
    try {
      const asset = await retireAsset(
        req.orgMembership!.organizationId,
        getParam(req.params.assetId),
        req.user!.id,
        getClientIp(req)
      );
      res.status(200).json({
        success: true,
        asset,
      });
    } catch (err) {
      next(err);
    }
  }
);

assetRouter.get(
  "/:assetId/scans",
  requireAuth,
  requireOrgRole(),
  validate({ params: assetIdParamsSchema }),
  async (req, res, next) => {
    try {
      const scans = await listAssetScans(
        req.orgMembership!.organizationId,
        getParam(req.params.assetId)
      );
      res.status(200).json({
        success: true,
        scans,
      });
    } catch (err) {
      next(err);
    }
  }
);

assetRouter.post(
  "/:assetId/scan",
  requireAuth,
  requireOrgRole(),
  scanRateLimiter,
  validate({ params: assetIdParamsSchema }),
  async (req, res, next) => {
    try {
      const outcome = await scanAsset(
        req.orgMembership!.organizationId,
        getParam(req.params.assetId),
        req.user!.id,
        getClientIp(req)
      );
      res.status(201).json({
        success: true,
        ...outcome,
      });
    } catch (err) {
      next(err);
    }
  }
);

export default assetRouter;
