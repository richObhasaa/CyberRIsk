import type { RequestHandler } from "express";
import { z } from "zod";
import { supabaseAdmin } from "../db/supabase";
import { AppError } from "./errorHandler";
import type { AudienceTag, OrgRole } from "./requireAuth";

const uuidSchema = z.string().uuid();

export function requireOrgRole(allowedRoles?: OrgRole[]): RequestHandler {
  return async (req, _res, next) => {
    if (!req.user) {
      next(new AppError(401, "UNAUTHORIZED", "Authentication required"));
      return;
    }

    const rawOrgId = req.params.orgId;
    const orgId = Array.isArray(rawOrgId) ? rawOrgId[0] : rawOrgId;
    const parsed = uuidSchema.safeParse(orgId);

    if (!parsed.success) {
      next(new AppError(400, "INVALID_ORG_ID", "Invalid organization ID"));
      return;
    }

    try {
      const { data, error } = await supabaseAdmin
        .from("organization_members")
        .select("organization_id, role, audience_tag")
        .eq("organization_id", parsed.data)
        .eq("user_id", req.user.id)
        .maybeSingle();

      if (error) {
        next(error);
        return;
      }

      if (!data) {
        next(
          new AppError(
            403,
            "ORG_ACCESS_DENIED",
            "You do not have access to this organization"
          )
        );
        return;
      }

      const role = data.role as OrgRole;
      if (allowedRoles && !allowedRoles.includes(role)) {
        next(
          new AppError(
            403,
            "INSUFFICIENT_ROLE",
            "You do not have permission to perform this action"
          )
        );
        return;
      }

      req.orgMembership = {
        organizationId: parsed.data,
        role,
        audienceTag: (data.audience_tag ?? null) as AudienceTag | null,
      };
      next();
    } catch (err) {
      next(err);
    }
  };
}
