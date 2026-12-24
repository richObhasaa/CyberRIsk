import { Router, type Response } from "express";
import { ENV } from "../../config/env";
import { createSupabaseUserClient } from "../../db/supabase";
import { AppError } from "../../middleware/errorHandler";
import {
  loginRateLimiter,
  refreshRateLimiter,
  registerRateLimiter,
} from "../../middleware/rateLimit";
import {
  ACCESS_COOKIE_NAME,
  REFRESH_COOKIE_NAME,
  requireAuth,
} from "../../middleware/requireAuth";
import { validate } from "../../middleware/validate";
import {
  loginSchema,
  registerSchema,
  type LoginInput,
  type RegisterInput,
} from "./auth.schemas";

const router = Router();

const ACCESS_COOKIE_MAX_AGE_MS = 60 * 60 * 1000;
const REFRESH_COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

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
      const supabase = createSupabaseUserClient();
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: full_name !== undefined ? { full_name } : {},
        },
      });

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
      next(err);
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
      const supabase = createSupabaseUserClient();
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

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
      next(err);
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
    const supabase = createSupabaseUserClient();
    const { data, error } = await supabase.auth.refreshSession({
      refresh_token: refreshToken,
    });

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
    clearAuthCookies(res);
    next(err);
  }
});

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
