import cookieParser from "cookie-parser";
import cors from "cors";
import express, { type ErrorRequestHandler } from "express";
import helmet from "helmet";
import { ENV } from "./config/env";
import { parseTrustProxy } from "./middleware/clientIp";
import { errorHandler } from "./middleware/errorHandler";
import { apiRateLimiter } from "./middleware/rateLimit";
import { assessmentRouter, auditorRouter } from "./modules/assessments/assessment.routes";
import assetRouter from "./modules/assets/asset.routes";
import authRouter from "./modules/auth/auth.routes";
import evidenceRouter from "./modules/evidence/evidence.routes";
import frameworkRouter from "./modules/frameworks/framework.routes";
import domainRouter from "./modules/organizations/domain.routes";
import { inviteRouter, orgRouter } from "./modules/organizations/org.routes";
import scannerRouter from "./modules/scanner/scanner.routes";
import poamRouter from "./modules/poam/poam.routes";
import { dashboardRouter, reportRouter } from "./modules/reports/report.routes";
import healthRouter from "./routes/health";

const malformedJsonHandler: ErrorRequestHandler = (err, _req, res, next) => {
  if (
    err instanceof SyntaxError &&
    "status" in err &&
    (err as { status?: number }).status === 400 &&
    "body" in err
  ) {
    res.status(400).json({
      success: false,
      code: "INVALID_JSON",
      message: "Malformed JSON request body",
    });
    return;
  }
  next(err);
};

export function createApp() {
  const app = express();

  app.set("trust proxy", parseTrustProxy(ENV.TRUST_PROXY));
  app.use(helmet());
  app.use(
    cors({
      origin: ENV.APP_ORIGIN,
      credentials: true,
    })
  );
  app.use(cookieParser());
  app.use(express.json({ limit: "1mb" }));
  app.use(malformedJsonHandler);

  app.use("/api/v1", apiRateLimiter);

  app.use("/api/v1/health", healthRouter);
  app.use("/api/v1/auth", authRouter);
  app.use("/api/v1/orgs", orgRouter);
  app.use("/api/v1/orgs/:orgId/domains", domainRouter);
  app.use("/api/v1/orgs/:orgId/assets", assetRouter);
  app.use("/api/v1/orgs/:orgId/evidence", evidenceRouter);
  app.use("/api/v1/orgs/:orgId/assessments", reportRouter);
  app.use("/api/v1/orgs/:orgId/assessments", assessmentRouter);
  app.use("/api/v1/orgs/:orgId/dashboard", dashboardRouter);
  app.use("/api/v1/orgs/:orgId/poam", poamRouter);
  app.use("/api/v1/auditor", auditorRouter);
  app.use("/api/v1/scanner", scannerRouter);
  app.use("/api/v1/invites", inviteRouter);
  app.use("/api/v1/frameworks", frameworkRouter);

  app.use((_req, res) => {
    res.status(404).json({
      success: false,
      code: "NOT_FOUND",
      message: "Route not found",
    });
  });

  app.use(errorHandler);

  return app;
}

if (require.main === module) {
  const app = createApp();
  app.listen(ENV.PORT, () => {
    console.log(`Assetra API running on http://localhost:${ENV.PORT}`);
  });
}
