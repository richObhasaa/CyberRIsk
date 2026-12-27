import { Router, type RequestHandler } from "express";
import { supabaseAdmin } from "../../db/supabase";
import { getClientIp } from "../../middleware/clientIp";
import { AppError } from "../../middleware/errorHandler";
import { scanRateLimiter } from "../../middleware/rateLimit";
import { requireAuth, type OrgRole } from "../../middleware/requireAuth";
import { validate } from "../../middleware/validate";
import {
  attachAssetSchema,
  quickScanSchema,
  scanIdParamsSchema,
  type AttachAssetInput,
  type QuickScanInput,
} from "../assets/asset.schemas";
import {
  createAsset,
  extractHostname,
  getVerifiedDomains,
  isHostnameVerified,
  notifyAssetScanned,
  persistScanResult,
  type AssetRow,
  type ScanRow,
} from "../assets/asset.service";
import { writeAuditLog } from "../audit-log/auditLog.service";
import { runPassiveScan } from "./scanner.service";
import { STANDARD_WEB_PORTS } from "./ssrfGuard";
import { isSameScanTarget } from "./targetHost";

const SCAN_COLUMNS =
  "id, organization_id, asset_id, scan_profile, target_url, resolved_ip, score, summary_counts_json, observations_json, diff_from_scan_id, diff_json, triggered_by, scanned_at";

const FINDING_COLUMNS =
  "id, scan_id, organization_id, asset_id, control_code, finding_type, severity, title, description, remediation_hint, evidence_detail_json, status";

const ASSET_COLUMNS =
  "id, organization_id, name, asset_type, url, hostname, owner, location, environment, confidentiality, integrity, availability, cia_impact_score, status, created_at, updated_at";

function getParam(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] : value ?? "";
}

async function getOrgMembership(
  userId: string,
  organizationId: string
): Promise<{ role: OrgRole } | null> {
  const { data, error } = await supabaseAdmin
    .from("organization_members")
    .select("role")
    .eq("organization_id", organizationId)
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    throw error;
  }

  if (!data) {
    return null;
  }

  return { role: data.role as OrgRole };
}

async function fetchScanById(scanId: string): Promise<ScanRow> {
  const { data, error } = await supabaseAdmin
    .from("asset_scans")
    .select(SCAN_COLUMNS)
    .eq("id", scanId)
    .maybeSingle();

  if (error) {
    throw error;
  }

  if (!data) {
    throw new AppError(404, "SCAN_NOT_FOUND", "Scan not found");
  }

  return data as ScanRow;
}

export const scannerRouter = Router();

// The organization comes from the body here, so the member check must run before the per-organization scan limit.
const requireBodyOrgMember: RequestHandler = async (req, _res, next) => {
  try {
    const { organization_id: organizationId } = req.body as QuickScanInput;
    const membership = await getOrgMembership(req.user!.id, organizationId);
    if (!membership) {
      throw new AppError(
        403,
        "ORG_ACCESS_DENIED",
        "You do not have access to this organization"
      );
    }
    req.orgMembership = {
      organizationId,
      role: membership.role,
      audienceTag: null,
    };
    next();
  } catch (err) {
    next(err);
  }
};

scannerRouter.post(
  "/quick-scan",
  requireAuth,
  validate({ body: quickScanSchema }),
  requireBodyOrgMember,
  scanRateLimiter,
  async (req, res, next) => {
    try {
      const { url, organization_id: organizationId } = req.body as QuickScanInput;

      const hostname = extractHostname(url, null);
      const verifiedDomains = await getVerifiedDomains(organizationId);
      const domainVerified = hostname
        ? isHostnameVerified(hostname, verifiedDomains)
        : false;

      // Quick-scan is strictly passive_only and never probes TCP ports.
      const result = await runPassiveScan({
        targetUrl: url,
        profile: "passive_only",
        ...(domainVerified ? {} : { allowedPorts: STANDARD_WEB_PORTS }),
      });

      const { scan, findings } = await persistScanResult({
        organizationId,
        assetId: null,
        triggeredBy: req.user!.id,
        result,
      });

      res.status(201).json({
        success: true,
        scan,
        findings,
      });
    } catch (err) {
      next(err);
    }
  }
);

scannerRouter.get(
  "/scans/:scanId",
  requireAuth,
  validate({ params: scanIdParamsSchema }),
  async (req, res, next) => {
    try {
      const scanId = getParam(req.params.scanId);
      const scan = await fetchScanById(scanId);

      const membership = await getOrgMembership(req.user!.id, scan.organization_id);
      if (!membership) {
        throw new AppError(
          403,
          "ORG_ACCESS_DENIED",
          "You do not have access to this organization"
        );
      }

      const { data: findings, error: findingsError } = await supabaseAdmin
        .from("asset_scan_findings")
        .select(FINDING_COLUMNS)
        .eq("scan_id", scan.id)
        .eq("organization_id", scan.organization_id);

      if (findingsError) {
        throw findingsError;
      }

      res.status(200).json({
        success: true,
        scan,
        findings: findings ?? [],
      });
    } catch (err) {
      next(err);
    }
  }
);

scannerRouter.post(
  "/scans/:scanId/attach-asset",
  requireAuth,
  validate({ params: scanIdParamsSchema, body: attachAssetSchema }),
  async (req, res, next) => {
    try {
      const scanId = getParam(req.params.scanId);
      const body = req.body as AttachAssetInput;
      const scan = await fetchScanById(scanId);

      const membership = await getOrgMembership(req.user!.id, scan.organization_id);
      if (!membership) {
        throw new AppError(
          403,
          "ORG_ACCESS_DENIED",
          "You do not have access to this organization"
        );
      }

      if (membership.role !== "org_admin" && membership.role !== "security_lead") {
        throw new AppError(
          403,
          "INSUFFICIENT_ROLE",
          "You do not have permission to perform this action"
        );
      }

      if (scan.asset_id !== null) {
        throw new AppError(
          409,
          "SCAN_ALREADY_ATTACHED",
          "This scan is already attached to an asset and cannot be moved to another asset"
        );
      }

      const clientIp = getClientIp(req);
      let asset: AssetRow;
      let createdAsset = false;

      if (body.existing_asset_id) {
        const { data: existingAsset, error: assetError } = await supabaseAdmin
          .from("organization_assets")
          .select(ASSET_COLUMNS)
          .eq("id", body.existing_asset_id)
          .eq("organization_id", scan.organization_id)
          .maybeSingle();

        if (assetError) {
          throw assetError;
        }

        if (!existingAsset) {
          throw new AppError(404, "ASSET_NOT_FOUND", "Asset not found");
        }

        asset = existingAsset as AssetRow;
        if (asset.status === "retired") {
          throw new AppError(
            409,
            "ASSET_RETIRED",
            "Retired assets cannot be linked to new scans"
          );
        }
        if (!isSameScanTarget(asset.url, scan.target_url)) {
          throw new AppError(
            422,
            "SCAN_TARGET_MISMATCH",
            "This scan checked a different address than the asset's address, so it cannot be attached to it"
          );
        }
      } else {
        asset = await createAsset(
          scan.organization_id,
          req.user!.id,
          {
            name: body.name!,
            asset_type: body.asset_type ?? "web_app",
            url: scan.target_url,
            owner: body.owner,
            location: body.location,
            environment: body.environment ?? "prod",
            confidentiality: body.confidentiality!,
            integrity: body.integrity!,
            availability: body.availability!,
          },
          clientIp
        );
        createdAsset = true;
      }

      const { data: updatedScan, error: updateScanError } = await supabaseAdmin
        .from("asset_scans")
        .update({ asset_id: asset.id })
        .eq("id", scan.id)
        .eq("organization_id", scan.organization_id)
        .is("asset_id", null)
        .select(SCAN_COLUMNS)
        .maybeSingle();

      if (updateScanError || !updatedScan) {
        if (createdAsset) {
          try {
            await supabaseAdmin
              .from("organization_assets")
              .delete()
              .eq("id", asset.id)
              .eq("organization_id", scan.organization_id);
          } catch {
            // Best-effort cleanup of newly created asset on losing race
          }
        }
        if (updateScanError) {
          throw updateScanError;
        }
        throw new AppError(
          409,
          "SCAN_ALREADY_ATTACHED",
          "This scan is already attached to an asset and cannot be moved to another asset"
        );
      }

      const { error: updateFindingsError } = await supabaseAdmin
        .from("asset_scan_findings")
        .update({ asset_id: asset.id })
        .eq("scan_id", scan.id)
        .eq("organization_id", scan.organization_id);

      if (updateFindingsError) {
        throw updateFindingsError;
      }

      await writeAuditLog({
        organizationId: scan.organization_id,
        actorUserId: req.user!.id,
        entityType: "asset_scan",
        entityId: scan.id,
        action: "SCAN_ATTACHED_TO_ASSET",
        before: { asset_id: scan.asset_id },
        after: { asset_id: asset.id, created_asset: createdAsset },
        ipAddress: clientIp,
      });

      await notifyAssetScanned({ organizationId: scan.organization_id, assetId: asset.id });

      res.status(201).json({
        success: true,
        asset,
        scan: updatedScan,
      });
    } catch (err) {
      next(err);
    }
  }
);

export default scannerRouter;
