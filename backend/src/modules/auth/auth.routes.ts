import { Router, type Response } from "express";
import { ENV } from "../../config/env";
import { createSupabaseUserClient, supabaseAdmin } from "../../db/supabase";
import { getClientIp } from "../../middleware/clientIp";
import { AppError } from "../../middleware/errorHandler";
import {
  changePasswordRateLimiter,
  forgotPasswordRateLimiter,
  loginRateLimiter,
  refreshRateLimiter,
  registerRateLimiter,
  resendConfirmationRateLimiter,
  resetPasswordRateLimiter,
} from "../../middleware/rateLimit";
import {
  ACCESS_COOKIE_NAME,
  REFRESH_COOKIE_NAME,
  requireAuth,
} from "../../middleware/requireAuth";
import { validate } from "../../middleware/validate";
import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resendConfirmationSchema,
  resetPasswordSchema,
  type ChangePasswordInput,
  type ForgotPasswordInput,
  type LoginInput,
  type RegisterInput,
  type ResendConfirmationInput,
  type ResetPasswordInput,
} from "./auth.schemas";

const router = Router();

const ACCESS_COOKIE_MAX_AGE_MS = 60 * 60 * 1000;
const REFRESH_COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function classifySupabaseAuthError(
  error: unknown
): "rate_limited" | "unavailable" | "invalid" {
  const err = (error ?? {}) as {
    status?: number;
    code?: string;
    name?: string;
    message?: string;
  };
  const message = typeof err.message === "string" ? err.message : "";
  if (
    err.status === 429 ||
    err.code === "over_request_rate_limit" ||
    err.code === "over_email_send_rate_limit" ||
    /rate limit|too many requests/i.test(message)
  ) {
    return "rate_limited";
  }
  if (
    (err.status !== undefined && err.status >= 500) ||
    err.status === 0 ||
    err.name === "AuthRetryableFetchError" ||
    err.code === "request_timeout"
  ) {
    return "unavailable";
  }
  return "invalid";
}

function toAuthUpstreamError(kind: "rate_limited" | "unavailable"): AppError {
  if (kind === "rate_limited") {
    return new AppError(
      429,
      "RATE_LIMITED",
      "Too many authentication attempts, please try again later."
    );
  }
  return new AppError(
    503,
    "AUTH_SERVICE_UNAVAILABLE",
    "Authentication service is temporarily unavailable. Please try again."
  );
}

function getBaseCookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: ENV.NODE_ENV === "production",
    path: "/",
  };
}

function setAuthCookies(
  res: Response,
  accessToken: string,
  refreshToken: string
) {
  const base = getBaseCookieOptions();
  res.cookie(ACCESS_COOKIE_NAME, accessToken, {
    ...base,
    maxAge: ACCESS_COOKIE_MAX_AGE_MS,
  });
  res.cookie(REFRESH_COOKIE_NAME, refreshToken, {
    ...base,
    maxAge: REFRESH_COOKIE_MAX_AGE_MS,
  });
}

function clearAuthCookies(res: Response) {
  const base = getBaseCookieOptions();
  res.clearCookie(ACCESS_COOKIE_NAME, base);
  res.clearCookie(REFRESH_COOKIE_NAME, base);
}

router.post(
  "/register",
  registerRateLimiter,
  validate({ body: registerSchema }),
  async (req, res, next) => {
    const { email, password, full_name } = req.body as RegisterInput;

    try {
      const supabase = createSupabaseUserClient(undefined, {
        clientIp: getClientIp(req),
      });
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: full_name !== undefined ? { full_name } : {},
        },
      });

      if (error) {
        const kind = classifySupabaseAuthError(error);
        if (kind === "rate_limited" || kind === "unavailable") {
          next(toAuthUpstreamError(kind));
          return;
        }
      }

      if (error || !data?.user) {
        next(
          new AppError(
            400,
            "REGISTER_FAILED",
            error?.message || "Registration failed"
          )
        );
        return;
      }

      if (data.session) {
        setAuthCookies(
          res,
          data.session.access_token,
          data.session.refresh_token
        );
      }

      res.status(201).json({
        success: true,
        user: {
          id: data.user.id,
          email: data.user.email || "",
        },
        needsEmailConfirmation: !data.session,
      });
    } catch (err) {
      next(err instanceof AppError ? err : toAuthUpstreamError("unavailable"));
    }
  }
);

router.post(
  "/login",
  loginRateLimiter,
  validate({ body: loginSchema }),
  async (req, res, next) => {
    const { email, password } = req.body as LoginInput;

    try {
      const supabase = createSupabaseUserClient(undefined, {
        clientIp: getClientIp(req),
      });
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (error) {
        const kind = classifySupabaseAuthError(error);
        if (kind === "rate_limited" || kind === "unavailable") {
          next(toAuthUpstreamError(kind));
          return;
        }
      }

      if (error || !data?.session || !data?.user) {
        next(
          new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password")
        );
        return;
      }

      setAuthCookies(
        res,
        data.session.access_token,
        data.session.refresh_token
      );

      res.status(200).json({
        success: true,
        user: {
          id: data.user.id,
          email: data.user.email || "",
        },
      });
    } catch (err) {
      next(err instanceof AppError ? err : toAuthUpstreamError("unavailable"));
    }
  }
);

router.post("/refresh", refreshRateLimiter, async (req, res, next) => {
  const refreshToken = req.cookies?.[REFRESH_COOKIE_NAME];

  if (typeof refreshToken !== "string" || refreshToken.trim().length === 0) {
    clearAuthCookies(res);
    next(new AppError(401, "UNAUTHORIZED", "Refresh token required"));
    return;
  }

  try {
    const supabase = createSupabaseUserClient(undefined, {
      clientIp: getClientIp(req),
    });
    const { data, error } = await supabase.auth.refreshSession({
      refresh_token: refreshToken,
    });

    if (error) {
      const kind = classifySupabaseAuthError(error);
      if (kind === "rate_limited" || kind === "unavailable") {
        next(toAuthUpstreamError(kind));
        return;
      }
    }

    if (error || !data?.session || !data?.user) {
      clearAuthCookies(res);
      next(new AppError(401, "UNAUTHORIZED", "Invalid or expired session"));
      return;
    }

    setAuthCookies(res, data.session.access_token, data.session.refresh_token);

    res.status(200).json({
      success: true,
      user: {
        id: data.user.id,
        email: data.user.email || "",
      },
    });
  } catch (err) {
    next(err instanceof AppError ? err : toAuthUpstreamError("unavailable"));
  }
});

router.post(
  "/forgot-password",
  forgotPasswordRateLimiter,
  validate({ body: forgotPasswordSchema }),
  async (req, res, next) => {
    const { email } = req.body as ForgotPasswordInput;

    try {
      const supabase = createSupabaseUserClient(undefined, {
        clientIp: getClientIp(req),
      });
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${ENV.APP_ORIGIN}/auth/reset-password`,
      });

      if (error) {
        const kind = classifySupabaseAuthError(error);
        if (kind === "rate_limited" || kind === "unavailable") {
          next(toAuthUpstreamError(kind));
          return;
        }
      }

      res.status(200).json({
        success: true,
        message:
          "If an account exists for that email, a password reset link has been sent.",
      });
    } catch (err) {
      next(err instanceof AppError ? err : toAuthUpstreamError("unavailable"));
    }
  }
);

function isRecoveryAccessToken(token: string): boolean {
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  try {
    const payload = JSON.parse(
      Buffer.from(parts[1], "base64url").toString("utf8")
    ) as { amr?: unknown };
    if (!Array.isArray(payload.amr)) return false;
    return payload.amr.some(
      (entry) =>
        typeof entry === "object" &&
        entry !== null &&
        (entry as { method?: unknown }).method === "recovery"
    );
  } catch {
    return false;
  }
}

router.post(
  "/reset-password",
  resetPasswordRateLimiter,
  validate({ body: resetPasswordSchema }),
  async (req, res, next) => {
    const { access_token, token_hash, password } =
      req.body as ResetPasswordInput;

    try {
      const supabase = createSupabaseUserClient(undefined, {
        clientIp: getClientIp(req),
      });

      let userId: string;
      let sessionTokenToRevoke: string | null = null;

      if (token_hash) {
        const { data, error } = await supabase.auth.verifyOtp({
          token_hash,
          type: "recovery",
        });
        if (error) {
          const kind = classifySupabaseAuthError(error);
          if (kind === "rate_limited" || kind === "unavailable") {
            next(toAuthUpstreamError(kind));
            return;
          }
        }
        if (error || !data?.user) {
          next(
            new AppError(
              401,
              "INVALID_RESET_TOKEN",
              "Invalid or expired password reset token"
            )
          );
          return;
        }
        userId = data.user.id;
        sessionTokenToRevoke = data.session?.access_token ?? null;
      } else {
        if (!isRecoveryAccessToken(access_token!)) {
          next(
            new AppError(
              401,
              "INVALID_RESET_TOKEN",
              "Invalid or expired password reset token"
            )
          );
          return;
        }
        const { data, error } = await supabaseAdmin.auth.getUser(access_token!);
        if (error) {
          const kind = classifySupabaseAuthError(error);
          if (kind === "rate_limited" || kind === "unavailable") {
            next(toAuthUpstreamError(kind));
            return;
          }
        }
        if (error || !data?.user) {
          next(
            new AppError(
              401,
              "INVALID_RESET_TOKEN",
              "Invalid or expired password reset token"
            )
          );
          return;
        }
        userId = data.user.id;
        sessionTokenToRevoke = access_token!;
      }

      const { error: updateError } =
        await supabaseAdmin.auth.admin.updateUserById(userId, { password });

      if (updateError) {
        const kind = classifySupabaseAuthError(updateError);
        if (kind === "rate_limited" || kind === "unavailable") {
          next(toAuthUpstreamError(kind));
          return;
        }
        const status = (updateError as { status?: number }).status;
        next(
          new AppError(
            status !== undefined && status >= 400 && status < 500 ? 400 : 500,
            "PASSWORD_UPDATE_FAILED",
            updateError.message || "Failed to update password"
          )
        );
        return;
      }

      if (
        sessionTokenToRevoke &&
        typeof supabaseAdmin.auth.admin.signOut === "function"
      ) {
        await supabaseAdmin.auth.admin
          .signOut(sessionTokenToRevoke, "global")
          .catch(() => {});
      }

      clearAuthCookies(res);
      res.status(200).json({
        success: true,
        message:
          "Password updated. You can now sign in with your new password.",
      });
    } catch (err) {
      next(err instanceof AppError ? err : toAuthUpstreamError("unavailable"));
    }
  }
);

router.post(
  "/change-password",
  requireAuth,
  changePasswordRateLimiter,
  validate({ body: changePasswordSchema }),
  async (req, res, next) => {
    const { current_password, new_password } =
      req.body as ChangePasswordInput;

    try {
      const supabase = createSupabaseUserClient(undefined, {
        clientIp: getClientIp(req),
      });

      const { data: verifyData, error: verifyError } =
        await supabase.auth.signInWithPassword({
          email: req.user!.email,
          password: current_password,
        });

      if (verifyError) {
        const kind = classifySupabaseAuthError(verifyError);
        if (kind === "rate_limited" || kind === "unavailable") {
          next(toAuthUpstreamError(kind));
          return;
        }
      }

      if (verifyError || !verifyData?.user) {
        next(
          new AppError(
            401,
            "INVALID_CREDENTIALS",
            "Current password is incorrect"
          )
        );
        return;
      }

      const { error: updateError } =
        await supabaseAdmin.auth.admin.updateUserById(req.user!.id, {
          password: new_password,
        });

      if (updateError) {
        const kind = classifySupabaseAuthError(updateError);
        if (kind === "rate_limited" || kind === "unavailable") {
          next(toAuthUpstreamError(kind));
          return;
        }
        const status = (updateError as { status?: number }).status;
        next(
          new AppError(
            status !== undefined && status >= 400 && status < 500 ? 400 : 500,
            "PASSWORD_UPDATE_FAILED",
            updateError.message || "Failed to update password"
          )
        );
        return;
      }

      try {
        const { data: refreshed } = await supabase.auth.signInWithPassword({
          email: req.user!.email,
          password: new_password,
        });
        if (refreshed?.session) {
          setAuthCookies(
            res,
            refreshed.session.access_token,
            refreshed.session.refresh_token
          );
        }
      } catch {
        // best-effort; password update already succeeded
      }

      res.status(200).json({
        success: true,
        message: "Password changed successfully.",
      });
    } catch (err) {
      next(err instanceof AppError ? err : toAuthUpstreamError("unavailable"));
    }
  }
);

router.post(
  "/resend-confirmation",
  resendConfirmationRateLimiter,
  validate({ body: resendConfirmationSchema }),
  async (req, res, next) => {
    const { email } = req.body as ResendConfirmationInput;

    try {
      const supabase = createSupabaseUserClient(undefined, {
        clientIp: getClientIp(req),
      });
      const { error } = await supabase.auth.resend({
        type: "signup",
        email,
      });

      if (error) {
        const kind = classifySupabaseAuthError(error);
        if (kind === "rate_limited" || kind === "unavailable") {
          next(toAuthUpstreamError(kind));
          return;
        }
      }

      res.status(200).json({
        success: true,
        message:
          "If an unconfirmed account exists for that email, a confirmation email has been sent.",
      });
    } catch (err) {
      next(err instanceof AppError ? err : toAuthUpstreamError("unavailable"));
    }
  }
);

router.post("/logout", (_req, res) => {
  clearAuthCookies(res);
  res.status(200).json({ success: true });
});

router.get("/me", requireAuth, (req, res) => {
  res.status(200).json({
    success: true,
    user: req.user,
  });
});

export default router;
