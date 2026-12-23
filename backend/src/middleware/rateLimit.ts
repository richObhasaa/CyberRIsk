import { rateLimit, type Options } from "express-rate-limit";
import { ENV } from "../config/env";

export type RateLimiterOptions = Partial<Options> & {
  windowMs: number;
  limit: number;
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

export const authRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  message: "Too many authentication attempts, please try again later.",
});

export const scanRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  limit: 10,
  message: "Too many scan requests, please slow down.",
});

export const apiRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  message: "Too many API requests, please try again later.",
});
