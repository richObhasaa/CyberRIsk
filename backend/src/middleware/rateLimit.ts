import { createHash } from "crypto";
import type { Request } from "express";
import { ipKeyGenerator, rateLimit, type Options } from "express-rate-limit";
import { ENV } from "../config/env";
import {
  REFRESH_COOKIE_NAME,
  extractAccessToken,
} from "./requireAuth";

export type RateLimiterOptions = Partial<Options> & {
  windowMs: number;
  limit: Options["limit"];
  message?: string;
};

export function createRateLimiter(options: RateLimiterOptions) {
  const { message = "Too many requests, please try again later.", ...rest } =
    options;

  return rateLimit({
    standardHeaders: true,
    legacyHeaders: false,
    skip: () => ENV.NODE_ENV === "test",
    handler: (_req, res) => {
      res.status(429).json({
        success: false,
        code: "RATE_LIMITED",
        message,
      });
    },
    ...rest,
  });
}

// The browser reaches the API through the Next.js rewrite, which hides the client address, so
// limits are keyed on who is asking (token, email, organization), never on the raw secret.
const digest = (value: string): string => createHash("sha256").update(value).digest("hex");

const addressKey = (req: Request): string => `ip:${ipKeyGenerator(req.ip ?? "unknown")}`;

export const API_LIMIT_PER_TOKEN = 1000;
export const API_LIMIT_PER_ADDRESS = 3000;
export const AUTH_LIMIT_PER_EMAIL = 10;
export const REFRESH_LIMIT_PER_TOKEN = 30;
export const SCAN_LIMIT_PER_ORG = 10;

export function apiRateKey(req: Request): string {
  const token = extractAccessToken(req);
  return token ? `api:token:${digest(token)}` : `api:${addressKey(req)}`;
}

export function apiRateLimit(req: Request): number {
  return extractAccessToken(req) ? API_LIMIT_PER_TOKEN : API_LIMIT_PER_ADDRESS;
}

export function emailRateKey(prefix: string, req: Request): string {
  const email: unknown = req.body?.email;
  if (typeof email === "string" && email.trim().length > 0) {
    return `${prefix}:email:${digest(email.trim().toLowerCase())}`;
  }
  return `${prefix}:${addressKey(req)}`;
}

export function refreshRateKey(req: Request): string {
  const token: unknown = req.cookies?.[REFRESH_COOKIE_NAME];
  if (typeof token === "string" && token.trim().length > 0) {
    return `refresh:token:${digest(token.trim())}`;
  }
  return `refresh:${addressKey(req)}`;
}

// Needs req.orgMembership, so it must run after the membership check; outsiders never reach it.
export function scanRateKey(req: Request): string {
  const orgId = req.orgMembership?.organizationId;
  return orgId ? `scan:org:${orgId}` : `scan:${addressKey(req)}`;
}

export type LimiterOverrides = Partial<Options>;

export const buildApiRateLimiter = (overrides: LimiterOverrides = {}) =>
  createRateLimiter({
    windowMs: 15 * 60 * 1000,
    limit: apiRateLimit,
    keyGenerator: apiRateKey,
    message: "Too many API requests, please try again later.",
    ...overrides,
  });

export const buildEmailRateLimiter = (prefix: string, overrides: LimiterOverrides = {}) =>
  createRateLimiter({
    windowMs: 15 * 60 * 1000,
    limit: AUTH_LIMIT_PER_EMAIL,
    keyGenerator: (req) => emailRateKey(prefix, req),
    message: "Too many authentication attempts, please try again later.",
    ...overrides,
  });

export const buildRefreshRateLimiter = (overrides: LimiterOverrides = {}) =>
  createRateLimiter({
    windowMs: 15 * 60 * 1000,
    limit: REFRESH_LIMIT_PER_TOKEN,
    keyGenerator: refreshRateKey,
    message: "Too many authentication attempts, please try again later.",
    ...overrides,
  });

export const buildScanRateLimiter = (overrides: LimiterOverrides = {}) =>
  createRateLimiter({
    windowMs: 60 * 1000,
    limit: SCAN_LIMIT_PER_ORG,
    keyGenerator: scanRateKey,
    message: "Too many scan requests, please slow down.",
    ...overrides,
  });

export const apiRateLimiter = buildApiRateLimiter();
export const loginRateLimiter = buildEmailRateLimiter("login");
export const registerRateLimiter = buildEmailRateLimiter("register");
export const refreshRateLimiter = buildRefreshRateLimiter();
export const scanRateLimiter = buildScanRateLimiter();
export const forgotPasswordRateLimiter = buildEmailRateLimiter("forgot-password");
export const resendConfirmationRateLimiter = buildEmailRateLimiter("resend-confirm");
export const resetPasswordRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  limit: AUTH_LIMIT_PER_EMAIL,
  keyGenerator: (req) => `reset-password:${addressKey(req)}`,
  message: "Too many password reset attempts, please try again later.",
});
export const changePasswordRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  limit: AUTH_LIMIT_PER_EMAIL,
  keyGenerator: (req) =>
    req.user?.id
      ? `change-password:user:${req.user.id}`
      : `change-password:${addressKey(req)}`,
  message: "Too many password change attempts, please try again later.",
});
