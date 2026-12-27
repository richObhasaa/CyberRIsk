import type { RequestHandler } from "express";
import type { ZodIssue, ZodTypeAny } from "zod";

export interface ValidateSchemas {
  body?: ZodTypeAny;
  query?: ZodTypeAny;
  params?: ZodTypeAny;
}

interface ValidationIssueDetail {
  source: "body" | "query" | "params";
  path: (string | number)[];
  code: ZodIssue["code"];
  message: string;
}

function formatIssuePath(path: readonly PropertyKey[]): (string | number)[] {
  return path.map((segment) =>
    typeof segment === "symbol" ? String(segment) : segment
  );
}

export function validate(schemas: ValidateSchemas): RequestHandler {
  return (req, res, next) => {
    const issues: ValidationIssueDetail[] = [];

    if (schemas.body) {
      const result = schemas.body.safeParse(req.body);
      if (!result.success) {
        issues.push(
          ...result.error.issues.map((issue) => ({
            source: "body" as const,
            path: formatIssuePath(issue.path),
            code: issue.code,
            message: issue.message,
          }))
        );
      } else {
        req.body = result.data;
      }
    }

    if (schemas.query) {
      const result = schemas.query.safeParse(req.query);
      if (!result.success) {
        issues.push(
          ...result.error.issues.map((issue) => ({
            source: "query" as const,
            path: formatIssuePath(issue.path),
            code: issue.code,
            message: issue.message,
          }))
        );
      } else {
        req.query = result.data as typeof req.query;
      }
    }

    if (schemas.params) {
      const result = schemas.params.safeParse(req.params);
      if (!result.success) {
        issues.push(
          ...result.error.issues.map((issue) => ({
            source: "params" as const,
            path: formatIssuePath(issue.path),
            code: issue.code,
            message: issue.message,
          }))
        );
      } else {
        req.params = result.data as typeof req.params;
      }
    }

    if (issues.length > 0) {
      res.status(422).json({
        success: false,
        code: "VALIDATION_ERROR",
        message: "Validation failed",
        details: issues,
      });
      return;
    }

    next();
  };
}
