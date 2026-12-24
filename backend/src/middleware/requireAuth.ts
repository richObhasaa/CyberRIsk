import type { RequestHandler } from "express";
import { supabaseAdmin } from "../db/supabase";
import { AppError } from "./errorHandler";

export type OrgRole = "org_admin" | "security_lead" | "contributor" | "auditor";
export type AudienceTag = "technical" | "governance" | "business";

declare global {
  namespace Express {
    interface Request {
      user?: {
        id: string;
        email: string;
      };
      orgMembership?: {
        organizationId: string;
        role: OrgRole;
        audienceTag: AudienceTag | null;
      };
    }
  }
}

export const ACCESS_COOKIE_NAME = "assetra_access";
export const REFRESH_COOKIE_NAME = "assetra_refresh";

export function extractAccessToken(req: Parameters<RequestHandler>[0]): string | null {
  const cookieToken = req.cookies?.[ACCESS_COOKIE_NAME];
  if (typeof cookieToken === "string" && cookieToken.trim().length > 0) {
    return cookieToken.trim();
  }

  const authHeader = req.headers.authorization;
  if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
    const bearerToken = authHeader.slice("Bearer ".length).trim();
    if (bearerToken.length > 0) {
      return bearerToken;
    }
  }

  return null;
}

export const requireAuth: RequestHandler = async (req, _res, next) => {
  const token = extractAccessToken(req);
  if (!token) {
    next(new AppError(401, "UNAUTHORIZED", "Authentication required"));
    return;
  }

  try {
    const { data, error } = await supabaseAdmin.auth.getUser(token);
    if (error || !data?.user) {
      next(new AppError(401, "UNAUTHORIZED", "Authentication required"));
      return;
    }

    req.user = {
      id: data.user.id,
      email: data.user.email || "",
    };
    next();
  } catch (err) {
    next(err);
  }
};
