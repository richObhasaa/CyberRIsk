import crypto from "node:crypto";
import { resolveTxt as dnsResolveTxt } from "node:dns/promises";
import net from "node:net";
import { Router } from "express";
import { z } from "zod";
import { supabaseAdmin } from "../../db/supabase";
import { getClientIp } from "../../middleware/clientIp";
import { AppError } from "../../middleware/errorHandler";
import { requireAuth } from "../../middleware/requireAuth";
import { requireOrgRole } from "../../middleware/requireOrgRole";
import { validate } from "../../middleware/validate";
import { writeAuditLog } from "../audit-log/auditLog.service";

export type ResolveTxtFn = (domain: string) => Promise<string[][]>;

const DOMAIN_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const NUMERIC_ONLY_RE = /^[0-9]+$/;

function getParam(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] : value ?? "";
}

export function normalizeAndValidateDomain(raw: string): string | null {
  const trimmed = raw.trim().toLowerCase().replace(/\.+$/, "");
  if (!trimmed || trimmed.length > 253) {
    return null;
  }

  // Reject URLs, schemes, paths, queries, fragments, ports, credentials, brackets, whitespace.
  if (/[:/\\?#@[\]\s]/.test(trimmed)) {
    return null;
  }

  // Reject IPv4/IPv6 literals.
  if (net.isIP(trimmed) !== 0) {
    return null;
  }

  const labels = trimmed.split(".");
  if (labels.length < 2) {
    return null;
  }

  for (const label of labels) {
    if (!DOMAIN_LABEL_RE.test(label)) {
      return null;
    }
  }

  // Reject purely numeric TLD (e.g. non-canonical IP encodings).
  if (NUMERIC_ONLY_RE.test(labels[labels.length - 1])) {
    return null;
  }

  return trimmed;
}

const registerDomainSchema = z.object({
  domain: z
    .string()
    .trim()
    .min(1, "Domain is required")
    .max(255)
    .transform((value, ctx) => {
      const normalized = normalizeAndValidateDomain(value);
      if (!normalized) {
        ctx.addIssue({
          code: "custom",
          message:
            "Must be a valid domain name without protocol, path, port, or IP literal",
        });
        return z.NEVER;
      }
      return normalized;
    }),
});

const domainIdParamsSchema = z.object({
  orgId: z.string().uuid(),
  domainId: z.string().uuid(),
});

const DOMAIN_COLUMNS =
  "id, domain, verification_token, verified_at, verified_by, created_at";

export function createDomainRouter(deps?: { resolveTxtFn?: ResolveTxtFn }): Router {
  const router = Router({ mergeParams: true });
  const resolveTxtFn: ResolveTxtFn = deps?.resolveTxtFn ?? dnsResolveTxt;

  router.get("/", requireAuth, requireOrgRole(), async (req, res, next) => {
    try {
      const orgId = req.orgMembership!.organizationId;
      const { data, error } = await supabaseAdmin
        .from("organization_domains")
        .select(DOMAIN_COLUMNS)
        .eq("organization_id", orgId)
        .order("created_at", { ascending: false });

      if (error) {
        throw error;
      }

      res.status(200).json({
        success: true,
        domains: data ?? [],
      });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    "/",
    requireAuth,
    requireOrgRole(["org_admin", "security_lead"]),
    validate({ body: registerDomainSchema }),
    async (req, res, next) => {
      try {
        const orgId = req.orgMembership!.organizationId;
        const { domain } = req.body as z.infer<typeof registerDomainSchema>;
        const verificationToken = `assetra-verify=${crypto.randomBytes(16).toString("hex")}`;

        const { data, error } = await supabaseAdmin
          .from("organization_domains")
          .insert({
            organization_id: orgId,
            domain,
            verification_token: verificationToken,
            verified_at: null,
            verified_by: null,
          })
          .select(DOMAIN_COLUMNS)
          .single();

        if (error) {
          if ((error as { code?: string }).code === "23505") {
            throw new AppError(
              409,
              "DOMAIN_EXISTS",
              "Domain is already registered for this organization"
            );
          }
          throw error;
        }

        if (!data) {
          throw new Error("Failed to register domain");
        }

        await writeAuditLog({
          organizationId: orgId,
          actorUserId: req.user!.id,
          entityType: "organization_domain",
          entityId: data.id,
          action: "DOMAIN_REGISTERED",
          after: {
            domain: data.domain,
          },
          ipAddress: getClientIp(req),
        });

        res.status(201).json({
          success: true,
          domain: data,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    "/:domainId/verify",
    requireAuth,
    requireOrgRole(["org_admin", "security_lead"]),
    validate({ params: domainIdParamsSchema }),
    async (req, res, next) => {
      try {
        const orgId = req.orgMembership!.organizationId;
        const domainId = getParam(req.params.domainId);

        const { data: domainRow, error: fetchError } = await supabaseAdmin
          .from("organization_domains")
          .select(DOMAIN_COLUMNS)
          .eq("id", domainId)
          .eq("organization_id", orgId)
          .maybeSingle();

        if (fetchError) {
          throw fetchError;
        }

        if (!domainRow) {
          throw new AppError(404, "DOMAIN_NOT_FOUND", "Domain not found");
        }

        let txtRecords: string[][] = [];
        try {
          txtRecords = await resolveTxtFn(domainRow.domain);
        } catch {
          txtRecords = [];
        }

        const matched = txtRecords.some((chunks) =>
          chunks.join("").includes(domainRow.verification_token)
        );

        if (!matched) {
          res.status(200).json({
            success: true,
            verified: false,
            expectedRecord: domainRow.verification_token,
            message: "TXT verification record not found yet",
          });
          return;
        }

        const verifiedAt = new Date().toISOString();
        const { data: updated, error: updateError } = await supabaseAdmin
          .from("organization_domains")
          .update({
            verified_at: verifiedAt,
            verified_by: req.user!.id,
          })
          .eq("id", domainId)
          .eq("organization_id", orgId)
          .select(DOMAIN_COLUMNS)
          .single();

        if (updateError || !updated) {
          throw updateError ?? new Error("Failed to update domain verification status");
        }

        await writeAuditLog({
          organizationId: orgId,
          actorUserId: req.user!.id,
          entityType: "organization_domain",
          entityId: updated.id,
          action: "DOMAIN_VERIFIED",
          before: {
            verified_at: domainRow.verified_at,
            verified_by: domainRow.verified_by,
          },
          after: {
            domain: updated.domain,
            verified_at: updated.verified_at,
            verified_by: updated.verified_by,
          },
          ipAddress: getClientIp(req),
        });

        res.status(200).json({
          success: true,
          verified: true,
          domain: updated,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}

export const domainRouter = createDomainRouter();
export default domainRouter;
