import { z } from "zod";

export const assetTypeSchema = z.enum([
  "web_app",
  "api",
  "server",
  "database",
  "network",
  "endpoint",
  "saas",
]);

export const environmentSchema = z.enum(["prod", "staging", "dev"]);

export const ciaLevelSchema = z.enum(["low", "medium", "high"]);

export const assetStatusSchema = z.enum(["active", "retired"]);

export const httpUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(2048)
  .refine(
    (value) => {
      try {
        const parsed = new URL(value);
        return parsed.protocol === "http:" || parsed.protocol === "https:";
      } catch {
        return false;
      }
    },
    { message: "Must be a valid http or https URL" }
  );

export const assetIdParamsSchema = z.object({
  orgId: z.string().uuid(),
  assetId: z.string().uuid(),
});

export const listAssetsQuerySchema = z.object({
  status: assetStatusSchema.optional(),
});

export const createAssetSchema = z.object({
  name: z.string().trim().min(1).max(160),
  asset_type: assetTypeSchema,
  url: httpUrlSchema.optional(),
  hostname: z.string().trim().min(1).max(255).optional(),
  owner: z.string().trim().min(1).max(160).optional(),
  location: z.string().trim().min(1).max(160).optional(),
  environment: environmentSchema.default("prod"),
  confidentiality: ciaLevelSchema,
  integrity: ciaLevelSchema,
  availability: ciaLevelSchema,
});

export const updateAssetSchema = z
  .object({
    name: z.string().trim().min(1).max(160).optional(),
    asset_type: assetTypeSchema.optional(),
    url: httpUrlSchema.nullable().optional(),
    hostname: z.string().trim().min(1).max(255).nullable().optional(),
    owner: z.string().trim().min(1).max(160).nullable().optional(),
    location: z.string().trim().min(1).max(160).nullable().optional(),
    environment: environmentSchema.optional(),
    confidentiality: ciaLevelSchema.optional(),
    integrity: ciaLevelSchema.optional(),
    availability: ciaLevelSchema.optional(),
  })
  .refine((data) => Object.values(data).some((v) => v !== undefined), {
    message: "At least one field must be provided to update",
  });

export const quickScanSchema = z.object({
  url: httpUrlSchema,
  organization_id: z.string().uuid(),
});

export const scanIdParamsSchema = z.object({
  scanId: z.string().uuid(),
});

export const attachAssetSchema = z
  .object({
    existing_asset_id: z.string().uuid().optional(),
    name: z.string().trim().min(1).max(160).optional(),
    asset_type: assetTypeSchema.optional(),
    owner: z.string().trim().min(1).max(160).optional(),
    location: z.string().trim().min(1).max(160).optional(),
    environment: environmentSchema.optional(),
    confidentiality: ciaLevelSchema.optional(),
    integrity: ciaLevelSchema.optional(),
    availability: ciaLevelSchema.optional(),
  })
  .superRefine((data, ctx) => {
    if (data.existing_asset_id) {
      return;
    }
    const requiredFields = [
      "name",
      "confidentiality",
      "integrity",
      "availability",
    ] as const;
    for (const field of requiredFields) {
      if (data[field] === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [field],
          message: `${field} is required when creating a new asset`,
        });
      }
    }
  });

export type CreateAssetInput = z.infer<typeof createAssetSchema>;
export type UpdateAssetInput = z.infer<typeof updateAssetSchema>;
export type QuickScanInput = z.infer<typeof quickScanSchema>;
export type AttachAssetInput = z.infer<typeof attachAssetSchema>;
